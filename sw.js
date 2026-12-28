/**
 * The service worker: keeps one complete copy of the app, so that it opens and works without a
 * network (SPEC 8.8). It holds the app's own files only. Photos and paintings are in IndexedDB and
 * never come through here.
 *
 * One version, one cache. A new version is fetched whole beside the running one, then waits until
 * the page asks for it with {type: 'activate'} (js/pwa.js), so an open painting never gets half of
 * each.
 *
 * Every file is held against the SHA-256 on the list. While a new version is being uploaded, a host may
 * have this script already and one of the other files not yet. Such a mixture must never be kept: this
 * script would not change again, so no later visit could mend it, and the painter would be locked out.
 */

/* precache:start (written by tools/make-precache.mjs, do not edit) */
const VERSION = 'd7a830f7e3f0';
const FILES = [
  ['./', '587f26758fa9717151ee0da95e8c5a9dbc90fec22e0f7985e2f8e62bdab35780'],
  ['./css/base.css', '970d5e0942f41c42bf0a260fc1d9eae8fc7f26497b97e90db787d85a3361945d'],
  ['./css/components.css', 'e3cf05dbb50fd20f4c4a70dc71dadf22359e7fdec36cc578d340398a9f0f5a99'],
  ['./css/screens/done.css', 'aec39b15c2a1ab87262e40050e935d5633d8d3fcb72a512eb4ab9feb106e6915'],
  ['./css/screens/home.css', 'ef7e05d7c8e2374c0d2d2b19de3ad7f9dac7fc9f76bcf5f7185755c6994b2af7'],
  ['./css/screens/new.css', '83acfc914f3598f20b70e03f50820f80bbc76d952f3dc9f27d61c5f01969b7b0'],
  ['./css/screens/paint.css', 'f68c9f189a16db061490136a21fb60b17562e1ebbd8173b071fc4cfb236e7ab5'],
  ['./css/tokens.css', '8e43fdc95be7f963fcc979998a1274615f8b501ecc25b870f39bc65492d25217'],
  ['./icons/apple-touch-icon-152.png', '356b3745b8b960f2520449df7232941ae53f164795a170b01da1277526f6d475'],
  ['./icons/apple-touch-icon-167.png', '383d916c3ecc4ccf83bb17414ed631ba71357cfc081d3dc0aaa2fa1de6120424'],
  ['./icons/apple-touch-icon-180.png', 'a15512a23469a2ab2e2f572e7e02ac78020cc9941f9ebf1281af9746057e2df8'],
  ['./icons/favicon.png', 'c1985a038f45b559789de159207a6abe408d96ba4fef9e095895857cd55af19f'],
  ['./icons/icon-192.png', '3b3688b57e8030bc300b718a3d68ffd741023f125918229aa486fd44d9cda1a4'],
  ['./icons/icon-512.png', 'd1b14d40167b2ba4dc467aa3acc101785a90e53e3b4d3f7346f02e76c87b95ae'],
  ['./icons/icon-maskable-512.png', '103505bcdaed40f7c9e361d7823fd76089160ada4d5a68376a47c4cbb40f1094'],
  ['./js/app.js', '6c49d88643aff0b58c9a1627e99a72d77ba4540c40e5df78b1b502ecb566deaf'],
  ['./js/config.js', 'ae73c74144a5efc9e8a95012ee9da3e3d9a4a6635064f067349b8bf17393712b'],
  ['./js/core/color.js', 'faba3a32fcd936aa5ee7c3d16789df4fd34c0ae91154295a1bf7bc33921e829b'],
  ['./js/core/events.js', 'fd347c92fd3fead3c1c960dc3ed92127075eb56c3366608095c0c3953d4952dc'],
  ['./js/core/puzzle-deep.js', '6528c6e0732b98dea93972dc03240850c96554a219f4a279d2e4f179126c4ddb'],
  ['./js/core/puzzle.js', '6abeb07e65d24073315c0af626ebc8f176055d79d4b4d3e752dbfbe9b007d71d'],
  ['./js/core/stub-engine.js', '97af8e7ff33ede61d139b3e3166056b44d84ad9e2a070ac6c0495af86e3b1fc3'],
  ['./js/engine/client.js', '34cdca91830bec19adf41533931ea9d278cebe2d534c105fe5b83c9c96c2c8ba'],
  ['./js/engine/focus.js', '79ef82775f52d55b0ebd74751cebc2244864dae13265fe36d29f5608b221a5a1'],
  ['./js/engine/generate.js', 'f6f7199dcafe9b3d7a282099b0394c7fdf1131d867c219ca6f42926bd438aadb'],
  ['./js/engine/seg/atoms.js', 'e69fa81d81ec00dab061e77ddd887ade4acc4a27bff22d3e41559f5c2232aa5a'],
  ['./js/engine/seg/coloring.js', '6b4a68fd99f9e0992e759bfdb2843b409af6c56ec9ce014388c6b9ca3f14a2f9'],
  ['./js/engine/seg/density.js', 'cfb03543746323f6cf00a816555c8c85a22f686fd6a0844044177c60bc3d7ae2'],
  ['./js/engine/seg/grid.js', '9f8fbe3184dcfdbcb6c0b38173457009eb4579d80318468149fec8503fc68629'],
  ['./js/engine/seg/merge.js', '75e308b2f14c752599e707c9b0f3a2d171a6b651f483001d1a92522474e12469'],
  ['./js/engine/seg/palette.js', 'f800ba3a8f8d631d55f9d078a292a634cba4b7faa17f8945285073df7823083f'],
  ['./js/engine/seg/smooth.js', 'd5d492d42c0f3b3208409f01fc7468cb8b87cd68d7cf8324cb9191971208de85'],
  ['./js/engine/seg/space.js', '9c60fc9b90857ecf9a70783ce2175aab1649c2983b5018cb7ceb3ef9556a5557'],
  ['./js/engine/segment.js', '04f69d2277647a18ac3f5e752b75c694a979f05293550b379dae80c41667d9cc'],
  ['./js/engine/vec/arcs.js', '869e29bda52ddb97a10c042ee55885a0cc8fdb212d2cd7547b8e6ea441de62bd'],
  ['./js/engine/vec/fit.js', '4773b0df6e9c2e2edf242fd062078fbe7caf453a45a2a0f5b24b71fd9393da3d'],
  ['./js/engine/vec/labels.js', '19f878498d84beeea281ace12f87b925b87f715d8f76b1f65de6ec2a26eed167'],
  ['./js/engine/vec/smooth.js', '9b37e03fbc27a93e0afec58c9e750de7f4a3b52b7284236cec1a33b5e250f838'],
  ['./js/engine/vec/trace.js', '28bb87649f23385004fad44ab8432fe4c69a43bb740fca05a02b5ca6e5770a5c'],
  ['./js/engine/vectorize.js', '76f770fbcbb116cf0cbf21bf6a6ac38ff35350a989f1ba378ce701b57b316adc'],
  ['./js/engine/worker.js', '9e7fe574c54dc4fbf72f399aa8675c35343f7f781520d373a49ae86b7ed7ffe0'],
  ['./js/fx/confetti.js', 'f4f6b1aa8842167646c50e2c6e2abdfd9b562ba0b25f8cba5668d827183d39aa'],
  ['./js/fx/sound.js', '34e816506005f76c0f45c23dc8189be27e1b043a9462622dc85033d3cf0b667c'],
  ['./js/intake/image.js', '9c30d60919aae44098aacc63cbc5f18b48fc6cbbf3d724ce3b73c606167e5136'],
  ['./js/intake/samples.js', 'ea41a299e427a5c6c56b06c95eabdd458a0304b66ac89ee7ebac53ffe8f473ad'],
  ['./js/intake/samples/balloons.js', 'a2310ffddfe885e7a0dce785debdc85809df470a96d49169fc9ba9aa60463ab5'],
  ['./js/intake/samples/harbour.js', 'e92999addee2f41a5c6e79570193b92ab1e7b5837e919d45b0aaf5344b1057a4'],
  ['./js/intake/samples/koi.js', 'd9fe10c44167c34a975448f86c3c7ae03780e7e732052e6c46ba0b9263e987e8'],
  ['./js/intake/samples/macaw.js', '796ed80c9a86eb4a8b8eb2f2323ffbd1b1af3a3ec54f718fd21c1593479cf593'],
  ['./js/paint/anim.js', 'e8dcfa808f149651663205d1e6d04b83d478307847488fafd12adea56cee78a7'],
  ['./js/paint/camera.js', '6fc9ba0b4af30c1cc289d62e6bf239d7c0bccd79d4a3935ea9c9c691d04c3e0d'],
  ['./js/paint/export.js', 'eeae49d998e239e942ff29e8f3fc96852f3b24d93d5643382c60b790201f1e8b'],
  ['./js/paint/game.js', '6da44b4fea894bee7bd1c3e9235139f253fc4e5ae1a945e331408304b5bc464d'],
  ['./js/paint/gestures.js', '1e25e79cf8dea14e05c98bc90f81975d3d772b9c542a10590ef82d80dfcb26d1'],
  ['./js/paint/puzzle-index.js', 'f80163ff0697d7d6ff425b968be1ebf6ca07953108bb5453698af18115c04513'],
  ['./js/paint/renderer.js', 'a848a343c570c0e754228be834f5f111f54f9631927880b2b07ee8ed07fd384f'],
  ['./js/paint/tap-rule.js', '61a87f262650bec45433540e8ae33747823cfda17a36420d490480e3a5962817'],
  ['./js/paint/view.js', '9ec9d269028d65e66a5e8392953088f001e1d8b2bc40701e87f51a19a2f78c7b'],
  ['./js/pwa.js', '18e001eec7f3a49193d3b4e9d0930ec2164bc2ff4ff6781707cebbec85408cd6'],
  ['./js/store/db.js', 'b5e9b106e6303a1cb590b5fd97cfbfc03b58390e317b1dc4560ad64e38042a81'],
  ['./js/ui/components.js', '777cd0730256e74db4e9278ca7876e4335e4f3816affc9def6500bf2f564a2fc'],
  ['./js/ui/dom.js', '7c8f2f7a9792e720d29b95e07a8f3322f8a9aae1c6e5846b93c4a72093323d32'],
  ['./js/ui/error-words.js', '31a0d74d841f8357e194dd543dd771f8189db1cb3ecdfe2d7984a62b99dc795f'],
  ['./js/ui/handoff.js', '5d3563461af920c5b85db330373a6aedb5a3d389734eb35ce665bd766648eef0'],
  ['./js/ui/icons.js', '8926cf253a23b0e1a84268b44a30ba0d806cd25a90959650a9ad12028f3c486e'],
  ['./js/ui/overlays.js', 'fe3bc45fd66caf16b2de6f2e964c2737a696fbab690e7bac4a0b630981691cee'],
  ['./js/ui/paint-look.js', '69c682043c90d8676ef233b2591e22f3b4fad1a4305f96a13261d779175e2946'],
  ['./js/ui/screens/done.js', '663f9e66876e3909a8958e358bca177a4416c5d35240301a4aad683c1c662dcd'],
  ['./js/ui/screens/home.js', '6f3fcb4f1618343409e603c35a97faf58d3e421ced42064ea9438bdcd518ffe4'],
  ['./js/ui/screens/new.js', 'b59678e85e7a0380d026fcc2b0a3ca3eecf6bf88e2f2a425e603490577277f3c'],
  ['./js/ui/screens/new/frame-step.js', 'c057e709150ddc2ce796e4fd76a748fc3aa8a2933dbb74f1dc2ab7150c651667'],
  ['./js/ui/screens/new/geometry.js', 'eb3e165ec35c0da89f1f27b6f750032744b5e6be5ce04a04f82391e3296471f2'],
  ['./js/ui/screens/new/job.js', 'fdce2728f23c18c074ac801ae5661b4fe449ce16c99bbecfd9f4f0ccc602afa2'],
  ['./js/ui/screens/new/level-step.js', '8a13fc725b20c1843253a3990c19d73a083985c833f5320b93da1c87cc64fe20'],
  ['./js/ui/screens/new/look-step.js', 'ccf93438793e52de68121319ec37055a79aa717c1c923f8bcadca3381ed5155d'],
  ['./js/ui/screens/new/picture.js', '87b08e978bce76ad74ee5614106c028b713f264dd7ef65d62d2fb60fa6aa3dec'],
  ['./js/ui/screens/new/stages.js', 'bce2ff1d980fe2d05e39f4fa92473a1f0b4d2d5b7f44e74974a3eab178bff59e'],
  ['./js/ui/screens/new/wait-step.js', '1081253c9b89f00a0a199ff4e427e56412a9e3b75ba6d9c2454002ad0da4f0fa'],
  ['./js/ui/screens/new/waiting.js', 'f797cd953a63baa16401eb0bb4c33e7651439cff4c67a05c117633964b3f301a'],
  ['./js/ui/screens/new/words.js', '535369388770594549925c56f76dcb93d9ce4fa218d6236ba95b37663a722923'],
  ['./js/ui/screens/paint.js', 'cb57937c671ed039061fc938b9954f4198b62691dd05170ad9669f909c35dfae'],
  ['./js/ui/screens/paint/finder.js', 'ca545fbec37b00f973d7d733be1161dac6815942ff64770f56a0003217a8c0ff'],
  ['./js/ui/screens/paint/keeper.js', 'ba6f50510d2c6136c685c22d48be247521a0f265221fd506388b0beb73af7067'],
  ['./js/ui/screens/paint/palette.js', 'ff6b809a8bfcc6f90cfa17bc6a3a05044f02dc8dfb695e29a764c034d03b1413'],
  ['./js/ui/screens/paint/shelf.js', 'a142a3378488e472174c8a11911df69f7c1fa257ad973f0dd22f99b6e5274814'],
  ['./js/ui/screens/paint/speed.js', '226304e68f75ed31ec7b3a0c1812895a4378931749bc44dc047b00ecb972fe7a'],
  ['./js/ui/screens/paint/topbar.js', '540d676577dd0ed71c99a7bca19cdda9b7bb79393fcc4cf12a3458ab3c5beb54'],
  ['./js/ui/screens/paint/waiting.js', 'c810389cf8dee49a5b0c46c696d79112f9a982445ed1c2312ac66ac3981723a5'],
  ['./js/ui/screens/paint/wrong.js', 'e3deddc6bc25b5a74a133ea7424fe7ef6eaa417e03d4e8790bf9b4c77c685810'],
  ['./js/ui/screens/settings.js', '94ff513bd4d4d68843f8306c7868500b67c50bd760d3dcaf22502414b1ef3b93'],
  ['./js/ui/shell/gate.js', '32f5063a2ee98319fda4fa03df262ec969763ffa6fc48e55255285b5cfc8fcc1'],
  ['./js/ui/shell/lifecycle.js', '4755607acb20673ff3871ce0cfd27e84d98a9f7c8e36d2c20bacc65e92de839e'],
  ['./js/ui/shell/nav.js', '61a24ef35467bdd4465b7adb90e4da433f8ebea624864d63689edf98cdfb0ec9'],
  ['./js/ui/shell/page-guards.js', '3f7f4f84f43ea74df7eb7b60d45cf9d8d2775cf217c7a0aeb37e0291aabf50e4'],
  ['./js/ui/shell/routes.js', 'ab8134b4695f7fe25901c070631566bda86a3b92310863377ac9c0a415bc2f48'],
  ['./js/ui/shell/saver.js', '7a6786456fc765a798764a256320a7b43dcaa8a5ef3e0448f3d2bf313e191234'],
  ['./js/ui/strings.js', '15f595990dd4054afcf8890dda2a720e868eb7e2b90292f69cc807886f000945'],
  ['./js/ui/unsaved.js', 'dd4ac04e7aea72e2da58944cd94ee1c26945f18e0ecd4ea82a27050197bd3eec'],
  ['./manifest.webmanifest', '0ba627ad68618f76999f4b8227e0851bad242d461d65ac7f7f80c1990283e354'],
];
/* precache:end */

const SCOPE = new URL('./', self.location.href);
const at = (path) => new URL(path, SCOPE).href;
const HOME = at('./');
/** Address to SHA-256. */
const LISTED = new Map(FILES.map(([path, hash]) => [at(path), hash]));

// Caches belong to the whole host, which may hold other sites in other folders. The folder is in
// the name, so that one copy of the app never deletes another's.
const FAMILY = `dabble-app|${SCOPE.pathname}|`;
const CACHE = FAMILY + VERSION;

/** Pages in this folder that are not the app: the iPad test page, and dev pages on the PC. */
const OTHER_PAGES = /^(probe(\.html)?$|dev\/)/;

/** How long one file may take. An answer that never comes would hold up the install for ever. */
const FILE_LIMIT_MS = 60_000;
/**
 * Files on their way at one time. Asked for all at once, most of them would wait for one of the few
 * connections a browser opens to a host, and use up their time with waiting.
 */
const AT_ONCE = 4;

/** One file, fresh from the host: the browser's own HTTP cache could still hold the last version's. */
async function readFile(url, hash, signal) {
  const response = await fetch(new Request(url, { cache: 'reload', signal }));
  // A redirected answer is refused by the browser when it opens a page, and is seldom the file.
  if (!response.ok || response.redirected) {
    throw new Error(`Not installed: ${url} answered ${response.redirected ? 'with a redirect' : response.status}`);
  }
  const { status, statusText, headers } = response;
  const body = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
  if ([...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('') !== hash) {
    throw new Error(`Not installed: ${url} is cut off, or not of version ${VERSION}`);
  }
  return new Response(body, { status, statusText, headers });
}

/** The same, given up when it takes too long. */
async function fetchFile(url, hash) {
  const control = new AbortController();
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Not installed: ${url} did not come within ${FILE_LIMIT_MS / 1000} s`));
      control.abort();
    }, FILE_LIMIT_MS);
  });
  try {
    return await Promise.race([readFile(url, hash, control.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** These files of the list, by address. The first one that fails ends it, and no more are asked for. */
async function fetchAll(entries) {
  const left = [...entries];
  const responses = new Map();
  const next = async () => {
    while (left.length) {
      const [url, hash] = left.shift();
      try {
        responses.set(url, await fetchFile(url, hash));
      } catch (error) {
        left.length = 0;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  return responses;
}

/** Stores all of them or none. */
async function keep(responses) {
  // After a return to an earlier version this can be the cache in use: then a failure leaves it be.
  const isNew = !(await caches.has(CACHE));
  try {
    const cache = await caches.open(CACHE);
    await Promise.all([...responses].map(([url, response]) => cache.put(url, response)));
  } catch (error) {
    if (isNew) await caches.delete(CACHE);
    throw error;
  }
}

async function install() {
  await keep(await fetchAll(LISTED));
}

/** What is on the list and not in the cache. Asking does not make the cache. */
async function lost() {
  if (!(await caches.has(CACHE))) return [...LISTED];
  const stored = new Set((await (await caches.open(CACHE)).keys()).map((request) => request.url));
  return [...LISTED].filter(([url]) => !stored.has(url));
}

/**
 * Whether the whole list is in the cache, after an attempt to mend it. The browser may clear a cache
 * and leave the worker in charge; this script does not change then, so no install would come to help.
 */
async function isWhole() {
  try {
    const entries = await lost();
    if (!entries.length) return true;
    await keep(await fetchAll(entries));
    return !(await lost()).length;
  } catch (error) {
    // No network, or the host already has another version, which will install by itself.
    console.info('The offline copy is not complete.', error);
    return false;
  }
}

/** One mending at a time, however many windows ask. */
let checking = null;
async function tell(port) {
  if (!checking) checking = isWhole().finally(() => { checking = null; });
  port.postMessage(await checking);
}

/**
 * Deletes the caches of earlier versions, then takes over open pages that have no worker yet.
 *
 * While yet another version is installing or waiting, every cache stays: one of them is that version's,
 * and its worker would never fetch its files again. It clears up itself when its turn comes. The names
 * are read first, so a version that starts after the look at the registration has no cache among them.
 *
 * Why claim: on the very first visit the page loads its samples and its engine later, when they are
 * first used. Claimed, it gets them from the cache, so the app works offline from that moment and
 * not only from the next start. It mixes no versions: a page that ran on an older worker is
 * reloaded by js/pwa.js.
 */
async function activate() {
  const names = await caches.keys();
  const { installing, waiting } = self.registration;
  if (!installing && !waiting) {
    await Promise.all(names.filter((name) => name.startsWith(FAMILY) && name !== CACHE).map((name) => caches.delete(name)));
  }
  await self.clients.claim();
}

async function answer(url, request) {
  // Hosts add Vary headers; there is only one kind of each file. Not `open`: it would make a lost cache anew, empty.
  const stored = await caches.match(url, { cacheName: CACHE, ignoreVary: true });
  return stored || fetch(request);
}

// No skipWaiting here: a new version waits until the page asks.
self.addEventListener('install', (event) => event.waitUntil(install()));
self.addEventListener('activate', (event) => event.waitUntil(activate()));

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'activate') event.waitUntil(self.skipWaiting());
  if (event.data && event.data.type === 'check' && event.ports[0]) event.waitUntil(tell(event.ports[0]));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(SCOPE.href)) return;
  if (request.mode === 'navigate') {
    const page = new URL(request.url).pathname.slice(SCOPE.pathname.length);
    if (!OTHER_PAGES.test(page)) event.respondWith(answer(HOME, request));
    return;
  }
  const url = request.url.split('#')[0];
  // Not on the list: the browser asks the network as usual, and nothing is kept.
  if (LISTED.has(url)) event.respondWith(answer(url, request));
});
