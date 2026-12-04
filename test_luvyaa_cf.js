process.env.CF_SOLVER_URL = 'https://cap.jhx.my.id';

const { getHtmlCf } = require('./src/utils/httpClient');
const cheerio = require('cheerio');

async function main() {
  console.log('Testing getHtmlCf with JH-Solver...');
  const html = await getHtmlCf('https://v6.luvyaa.co/manga/?status=&type=&order=update');
  const $ = cheerio.load(html);
  const cards = $('.bs').length;
  console.log('cards:', cards);
  if (cards > 0) {
    console.log('first title:', $('.bs .tt').first().text().trim());
    console.log('SUCCESS!');
  } else {
    console.log('No cards found — still blocked?');
    console.log('body snippet:', $('body').html()?.substring(0, 300));
  }
}

main().then(() => process.exit(0)).catch(e => { console.error('ERROR:', e.message); process.exit(1); });
