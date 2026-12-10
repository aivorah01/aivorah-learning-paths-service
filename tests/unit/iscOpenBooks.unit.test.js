const mockList = jest.fn();
jest.mock('../../services/supabase', () => ({ storage: { from: jest.fn(() => ({ list: (...a) => mockList(...a) })) } }));

const books = require('../../services/iscOpenBooks');
const icseBooks = require('../../data/icse-books.json');

const OLD_URL = process.env.SUPABASE_URL;
beforeEach(() => {
  mockList.mockReset();
  books._listed.clear();
  process.env.SUPABASE_URL = 'https://proj.supabase.co';
});
afterAll(() => { process.env.SUPABASE_URL = OLD_URL; });

describe('the ISC open-book map', () => {
  test('uses only CC BY books (commercial use allowed), never the non-commercial 2e editions', () => {
    for (const b of Object.values(books._data().books)) {
      expect(b.licence).toBe('CC BY 4.0');
      expect(b.pdfUrl).toMatch(/^https:\/\/assets\.openstax\.org\//);
      expect(b.slug).not.toMatch(/-2e$/);
    }
  });

  test('every mapped ISC chapter exists in the ICSE books, and every OpenStax chapter it uses has an expected title', () => {
    const d = books._data();
    for (const [g, subjects] of Object.entries(d.isc)) {
      for (const [subject, entry] of Object.entries(subjects)) {
        const real = icseBooks[g][subject].chapters.map((c) => String(c.chapter));
        for (const [chapter, nums] of Object.entries(entry.chapters)) {
          expect(real).toContain(chapter);
          for (const n of nums) expect(d.books[entry.book].chapters[n]).toBeTruthy();
        }
      }
    }
    expect(books.allChapterBooks()).toHaveLength(81);
  });

  test('an ISC chapter resolves to its OpenStax chapters, storage path and credit line', () => {
    expect(books.chapterBook('Grade 11', 'physics', 10)).toMatchObject({
      bookKey: 'physics',
      openstaxChapters: [11, 12],
      path: 'grade11/physics/chapter-10.pdf',
      title: 'OpenStax College Physics, ch. 11, 12 · CC BY 4.0 · free at openstax.org',
    });
    expect(books.chapterBook('Grade 11', 'Chemistry', 14)).toBeNull(); // Environmental Chemistry: no open chapter
    expect(books.chapterBook('Grade 9', 'Physics', 1)).toBeNull();
    expect(books.chapterBook('Grade 11', 'Hindi', 1)).toBeNull();
  });
});

describe('openBookFor', () => {
  test('links the chapter PDF only when it is in the bucket', async () => {
    mockList.mockResolvedValue({ data: [{ name: 'chapter-10.pdf' }], error: null });
    await expect(books.openBookFor('Grade 11', 'Physics', 10)).resolves.toEqual({
      bookUrl: 'https://proj.supabase.co/storage/v1/object/public/isc-books/grade11/physics/chapter-10.pdf',
      bookTitle: 'OpenStax College Physics, ch. 11, 12 · CC BY 4.0 · free at openstax.org',
      bookCredit: 'Chapters 11, 12 of College Physics by Paul Peter Urone, Roger Hinrichs, OpenStax, licensed under CC BY 4.0. '
        + 'Excerpted and compressed by Aivorah. Free at openstax.org.',
      bookCreditUrl: 'https://openstax.org/details/books/college-physics',
      bookLicenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
    });
    expect(books.chapterBook('Grade 12', 'Physics', 1).credit).toMatch(/^Chapter 18 of College Physics/);
    expect(mockList).toHaveBeenCalledWith('grade11/physics', { limit: 1000 });
    await expect(books.openBookFor('Grade 11', 'Physics', 9)).resolves.toBeNull(); // not uploaded yet
    expect(mockList).toHaveBeenCalledTimes(1); // the folder listing is cached
  });

  test('a storage error or no Supabase URL means no open book (the study book stays)', async () => {
    mockList.mockResolvedValue({ data: null, error: { message: 'bucket not found' } });
    await expect(books.openBookFor('Grade 12', 'Biology', 9)).resolves.toBeNull();
    delete process.env.SUPABASE_URL;
    await expect(books.openBookFor('Grade 12', 'Biology', 9)).resolves.toBeNull();
  });
});

describe('PDF helpers', () => {
  const outlines = [
    { title: 'Preface', destpageposfrom1: 1 },
    { title: '1 Introduction: The Nature of Science and Physics', destpageposfrom1: 15 },
    { title: 'Chapter 2 | Kinematics', destpageposfrom1: 47 },
    { title: '3 Two-Dimensional Kinematics', destpageposfrom1: 95 },
    { title: 'Appendix A', destpageposfrom1: 130 },
  ];

  test('chapterRanges: each chapter runs to the page before the next bookmark; the last to the next non-chapter one', () => {
    const r = books.chapterRanges(outlines, 140);
    expect([...r.keys()]).toEqual([1, 2, 3]);
    expect(r.get(1)).toEqual({ title: 'Introduction: The Nature of Science and Physics', from: 15, to: 46 });
    expect(r.get(2)).toEqual({ title: 'Kinematics', from: 47, to: 94 });
    expect(r.get(3)).toEqual({ title: 'Two-Dimensional Kinematics', from: 95, to: 129 });
    expect(books.chapterRanges([{ title: '5 Last', destpageposfrom1: 10 }], 20).get(5)).toEqual({ title: 'Last', from: 10, to: 20 });
    expect(books.chapterRanges(null, 10).size).toBe(0);
  });

  test('chapterRanges: chapters nested in units, with section bookmarks inside them', () => {
    const nested = [
      { title: 'Unit 1. The Chemistry of Life', destpageposfrom1: 10, kids: [
        { title: '1 | The Study of Life', destpageposfrom1: 11, kids: [{ title: '1.1 The Science of Biology', destpageposfrom1: 12 }] },
        { title: '2 | The Chemical Foundation of Life', destpageposfrom1: 40, kids: [{ title: '2.1 Atoms', destpageposfrom1: 41 }] },
      ] },
      { title: 'Unit 2. The Cell', destpageposfrom1: 70, kids: [{ title: '3 | Biological Macromolecules', destpageposfrom1: 71 }] },
      { title: 'Index', destpageposfrom1: 100 },
    ];
    const r = books.chapterRanges(nested, 120);
    expect([...r.keys()]).toEqual([1, 2, 3]);
    expect(r.get(1)).toEqual({ title: 'The Study of Life', from: 11, to: 39 });
    expect(r.get(2)).toEqual({ title: 'The Chemical Foundation of Life', from: 40, to: 69 });
    expect(r.get(3)).toEqual({ title: 'Biological Macromolecules', from: 71, to: 99 });
  });

  test('titleMatches: the map gives the start of the bookmark title, punctuation aside', () => {
    expect(books.titleMatches("Dynamics: Force and Newton's Laws of Motion", 'Dynamics: Force and Newton')).toBe(true);
    expect(books.titleMatches('Mendel’s Experiments and Heredity', 'Mendel')).toBe(true);
    expect(books.titleMatches('Kinematics', 'Two-Dimensional Kinematics')).toBe(false);
    expect(books.titleMatches('Anything', '')).toBe(false);
  });
});
