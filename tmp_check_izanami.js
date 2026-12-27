const IzanamiScansSource = require('./src/sources/izanamiscans/IzanamiScansSource');
const src = new IzanamiScansSource();

(async () => {
  console.log('=== getLatest ===');
  const latest = await src.getLatest(1);
  console.log('items:', latest.data.length, 'maxPage:', latest.maxPage);
  console.log('item[0]:', JSON.stringify(latest.data[0]));

  console.log('\n=== getDetails ===');
  const d = await src.getDetails('the-mysterious-worlds-greatest-martial-artist-little-prince');
  console.log('title:', d.title);
  console.log('type:', d.type, '| status:', d.status, '| rating:', d.rating);
  console.log('author:', d.author, '| year:', d.year);
  console.log('genres:', d.genres.map(g=>g.name).join(', '));
  console.log('chapters:', d.chapters.length, '| ch[0]:', d.chapters[0]);

  console.log('\n=== getGenres ===');
  const genres = await src.getGenres();
  console.log('total:', genres.length, 'first 5:', genres.slice(0,5).map(g=>g.name).join(', '));
})().catch(e => console.error('ERR:', e.message, e.stack?.split('\n')[1]));
