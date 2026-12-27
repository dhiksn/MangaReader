const AsmoriSource = require('./src/sources/asmori/AsmoriSource');
const src = new AsmoriSource();

(async () => {
  console.log('=== getLatest ===');
  const latest = await src.getLatest(1);
  console.log('items:', latest.data.length, 'maxPage:', latest.maxPage);
  console.log('item[0]:', JSON.stringify(latest.data[0]));

  console.log('\n=== getPopular ===');
  const popular = await src.getPopular(1);
  console.log('items:', popular.data.length);
  console.log('item[0]:', popular.data[0]?.title);

  console.log('\n=== getNewest ===');
  const newest = await src.getNewest(1);
  console.log('items:', newest.data.length);
  console.log('item[0]:', newest.data[0]?.title);

  console.log('\n=== getAz ===');
  const az = await src.getAz(1);
  console.log('items:', az.data.length);
  console.log('item[0]:', az.data[0]?.title);

  console.log('\n=== getDetails ===');
  const slug = latest.data[0]?.slug;
  const d = await src.getDetails(slug);
  console.log('title:', d.title);
  console.log('type:', d.type, '| status:', d.status, '| rating:', d.rating);
  console.log('author:', d.author, '| year:', d.year);
  console.log('genres:', d.genres.map(g => g.name).join(', '));
  console.log('chapters:', d.chapters.length, '| ch[0]:', JSON.stringify(d.chapters[0]));

  console.log('\n=== getGenres ===');
  const genres = await src.getGenres();
  console.log('total:', genres.length, '| first 5:', genres.slice(0,5).map(g=>g.name).join(', '));
})().catch(e => console.error('ERR:', e.message, e.stack?.split('\n')[1]));
