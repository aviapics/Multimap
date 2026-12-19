/**
 * Regenerates the README screenshots from the real app: npm run screenshots
 */
const fs = require('node:fs');
const path = require('node:path');
const { start, host, sleep, getWindow } = require('./harness');

const OUTPUT = path.join(__dirname, '..', 'docs', 'screenshots');
const MAP_LOAD_MS = 12000;

async function shoot(name) {
  await host("elements.syncToast.classList.add('hidden')");
  await sleep(300);
  const image = await getWindow().webContents.capturePage();
  fs.writeFileSync(path.join(OUTPUT, `${name}.jpg`), image.toJPEG(85));
  console.log('saved', name);
}

async function show({ layout = 'grid-4', tab = 'google', grid, layer = 'map', lat, lng, zoom }) {
  await host(`
    state.activeTabId = '${tab}';
    ${grid ? `state.gridPanes = ${JSON.stringify(grid)};` : ''}
    setGlobalLayer('${layer}', false);
    setLayout('${layout}');
    jumpToCoordinates(${lat}, ${lng}, ${zoom});
  `);
  await sleep(MAP_LOAD_MS);
}

start(async () => {
  fs.mkdirSync(OUTPUT, { recursive: true });
  getWindow().setContentSize(1600, 950);
  await sleep(8000);

  await show({ lat: 48.8584, lng: 2.2945, zoom: 16 });
  await shoot('grid-map');

  await show({ layer: 'satellite', lat: 29.9792, lng: 31.1342, zoom: 16 });
  await shoot('grid-satellite');

  await show({ grid: ['osm', 'ign', 'esri', 'sentinel2'], lat: 45.8992, lng: 6.1294, zoom: 13 });
  await shoot('grid-open-maps');

  await show({ grid: ['google', 'bing', 'apple', 'yandex'], lat: 48.8584, lng: 2.2945, zoom: 16 });
  await host('elements.btnToggleMapOnly.click()');
  await sleep(5000);
  await shoot('site-interfaces');
  await host('elements.btnToggleMapOnly.click()');

  await host("setFires('7days')");
  await show({ grid: ['google', 'bing', 'esri', 'osm'], lat: -8.5, lng: 23.5, zoom: 6 });
  await shoot('fires');
  await host("setFires('off')");

  await show({ layout: 'split-v', lat: 40.758, lng: -73.9855, zoom: 15 });
  await host(`elements.globalSearchInput.value = '40°41\\'21.3"N 74°02\\'40.2"W'; handleCoordinateInput({ target: elements.globalSearchInput });`).catch(() => {});
  await shoot('search');
  return 0;
});
