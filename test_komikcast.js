const KomikcastSource = require('./src/sources/komikcast/KomikcastSource');

(async () => {
  const k = new KomikcastSource();
  try {
    const latest = await k.getLatest(1);
    console.log('getLatest(1) count:', latest.data.length);
    console.log('First 3 items:', latest.data.slice(0, 3));

    const first = latest.data[0];
    if (first) {
      console.log('\n--- Testing getDetails for:', first.slug, '---');
      const det = await k.getDetails(first.slug);
      console.log('Detail:', {
        title: det.title,
        status: det.status,
        type: det.type,
        author: det.author,
        artist: det.artist,
        totalChapters: det.totalChapters,
        firstCh: det.chapters[0],
      });

      if (det.chapters[0]) {
        console.log('\n--- Testing getPages for:', first.slug, det.chapters[0].chapterNumber, '---');
        try {
          const pages = await k.getPages(first.slug, String(det.chapters[0].chapterNumber));
          console.log('Pages count:', pages.totalPages, 'first 2:', pages.pages.slice(0, 2));
        } catch (e) {
          console.error('getPages(slug, chNum) ERROR:', e.message);
        }

        console.log('\n--- Testing getPages with chapter.slug:', det.chapters[0].slug, '---');
        try {
          const pages2 = await k.getPages(det.chapters[0].slug);
          console.log('Pages2 count:', pages2.totalPages, 'first 2:', pages2.pages.slice(0, 2));
        } catch (e) {
          console.error('getPages(ch.slug) ERROR:', e.message);
        }
      }
    }
  } catch (e) {
    console.error('Test error:', e);
  }
})();
