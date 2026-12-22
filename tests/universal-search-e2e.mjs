// Run with a localhost static server and headless Chrome on the CDP port.
// The localhost-only mock requires no TMDB secret or deployed Worker.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const port = Number(process.env.HORIZON_CDP_PORT || 9227);
const base = process.env.HORIZON_SEARCH_URL || "http://127.0.0.1:4173/?mock=1";
const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const tab = tabs.find(value => value.type === "page");
assert.ok(tab, "headless Chrome page exists");
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let sequence = 0;
const pending = new Map();
const errors = [];
const requests = [];
socket.onmessage = event => {
  const message = JSON.parse(event.data);
  if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails);
  if (message.method === "Network.requestWillBeSent") requests.push(message.params.request.url);
  if (message.id && pending.has(message.id)) {
    const action = pending.get(message.id); pending.delete(message.id);
    message.error ? action.reject(Error(message.error.message)) : action.resolve(message.result);
  }
};
function send(method, params = {}) { return new Promise((resolve, reject) => {
  const id = ++sequence; pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
}); }
async function pressArrow(key) {
  const windowsVirtualKeyCode = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key];
  assert.ok(windowsVirtualKeyCode, "known arrow key");
  const params = { key, code: key, windowsVirtualKeyCode };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
}
async function evaluate(expression) {
  const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  return response.result.value;
}
async function until(expression, label, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { if (await evaluate(expression)) return; } catch (error) {
      if (!/context was destroyed|Cannot find context/.test(String(error))) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error(`Timed out waiting for ${label}; page=${await evaluate("location.href")} status=${await evaluate("document.querySelector('#search-status')?.textContent")} query=${await evaluate("document.querySelector('#query')?.value")} results=${await evaluate("document.querySelectorAll('#results button').length")} view=${await evaluate("Array.from(document.querySelectorAll('[id$=\\\"-view\\\"]')).filter(x=>!x.hidden).map(x=>x.id).join(',')")} state=${await evaluate("history.state?.horizonWatchView")}`);
}
async function navigate(url, stayHome = false) {
  await send("Page.navigate", { url });
  await until(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete' && !!window.HorizonUniversalSearch && document.activeElement.id === 'watch-toggle'`, "homepage ready");
  if (!stayHome) {
    await evaluate("document.querySelector('#search-toggle').click()");
    await until("document.activeElement.id === 'query'", "search ready");
  }
}
async function capture(path) {
  const result = await send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
  await writeFile(path, Buffer.from(result.data, "base64"));
}
try {
  await send("Runtime.enable"); await send("Page.enable");
  await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Network.setBlockedURLs", { urls: ["*horizon-video-lab-preview.ali-al-anbari.workers.dev*"] });
  await navigate(base);
  await evaluate("localStorage.clear(); sessionStorage.clear()");
  const cleanUrl = new URL(base); cleanUrl.searchParams.set("run", String(Date.now()));
  cleanUrl.searchParams.set("rec-fail", "1"); // Exercise the empty state even when the mock supplies trending titles.
  await navigate(cleanUrl.href, true);
  assert.equal(await evaluate("document.title"), "Horizon Watch");
  assert.equal(await evaluate("document.querySelector('#watch-hero-title').textContent"), "Find your next watch");
  assert.equal(await evaluate("document.querySelector('#watch-continue-section').hidden"), true);
  assert.equal(await evaluate("document.querySelector('#watch-recent-section')"), null);
  for (const id of ["tv-toggle", "movies-toggle", "discover-toggle", "history-toggle", "settings-toggle"]) {
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
    assert.equal(await evaluate("document.activeElement.id"), id);
  }
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  assert.equal(await evaluate("document.querySelector('#settings-view').hidden"), false);
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  assert.equal(await evaluate("document.querySelector('#watch-view').hidden"), false);
  await evaluate(`localStorage.setItem(window.HorizonSearchCore.HISTORY_KEY, JSON.stringify({version:2,items:[
    window.HorizonSearchCore.item('movie',550,'Fight Club',null,null,'off',1000,
      {progress:{position:600,duration:6000,updatedAt:2000,provider:'vidbolt',completed:false}}),
    window.HorizonSearchCore.item('tv',2190,'South Park',13,2,'off',900,
      {progress:{position:300,duration:1200,updatedAt:1500,provider:'vidbolt',completed:false}}),
    window.HorizonSearchCore.item('tv',2190,'South Park',13,3,'off',800,
      {progress:{position:200,duration:1200,updatedAt:1200,provider:'vidbolt',completed:false}}),
    window.HorizonSearchCore.item('tv',1396,'Breaking Bad',1,1,'off',700,
      {progress:{position:1200,duration:1200,updatedAt:1100,provider:'vidbolt',completed:true}}),
    window.HorizonSearchCore.item('movie',551,'Finished Film',null,null,'off',600,
      {progress:{position:6000,duration:6000,updatedAt:1000,provider:'vidbolt',completed:true}})
  ]}))`);
  const homeUrl = new URL(base); homeUrl.searchParams.set("run", "home-" + Date.now());
  homeUrl.searchParams.set("rec-fail", "1");
  await navigate(homeUrl.href, true);
  assert.equal(await evaluate("document.querySelector('#watch-hero-title').textContent"), "Fight Club");
  assert.equal(await evaluate("document.querySelectorAll('#watch-continue-row button').length"), 2);
  assert.equal(await evaluate("document.querySelector('#watch-recent-row')"), null);
  assert.equal(await evaluate("document.querySelector('#watch-hero-play') === null && document.querySelector('#home-toggle') === null"), true);
  await pressArrow("ArrowRight");
  assert.equal(await evaluate("document.activeElement.dataset.homeGroup"), "continue");
  await pressArrow("ArrowRight");
  assert.equal(await evaluate("document.activeElement.dataset.homeKey"), "tv:2190");
  await until("document.querySelector('#watch-hero-title').textContent === 'South Park'", "focused hero settles");
  await pressArrow("ArrowDown");
  assert.equal(await evaluate("document.activeElement.dataset.homeGroup"), "continue", "last row Down is a no-op");
  await pressArrow("ArrowUp");
  assert.equal(await evaluate("document.activeElement.id"), "watch-toggle");
  await pressArrow("ArrowRight");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  await until("document.querySelector('#episodes-view').hidden === false && document.activeElement.textContent === 'Resume S13 E2' && !!document.querySelector('#episode-list .episode-play')", "homepage TV opens exact episode");
  await pressArrow("ArrowDown");
  assert.equal(await evaluate("document.activeElement.dataset.episode"), "2");
  await evaluate("document.querySelector('#watch-toggle').click()");
  await until("document.querySelector('#watch-view').hidden === false", "return to homepage");
  await evaluate("document.querySelector('#history-toggle').click()");
  await until("document.querySelector('#history-list').textContent.includes('Finished Film')", "completed movie remains in History");
  assert.ok(await evaluate("[...document.querySelectorAll('#history-list button')].some(button => button.getAttribute('aria-label').includes('Finished Film'))"),
    "completed movie remains selectable in History");
  await evaluate("document.querySelector('#watch-toggle').click(); document.querySelector('#watch-continue-row button:first-child').click()");
  await until("document.querySelector('#details-view').hidden === false && document.activeElement.classList.contains('detail-primary')", "movie opens Details play action");
  await evaluate("document.querySelector('#watch-toggle').click()");
  assert.equal(await evaluate("document.querySelector('#watch-view').hidden"), false);
  await evaluate(`window.HorizonSearchCore.writeHistory(localStorage, window.HorizonSearchCore.item('movie',550,
    'Fight Club',null,null,'off',Date.now(),{progress:{position:1200,duration:6000,
      updatedAt:3000,provider:'vidbolt',completed:false}}))`);
  await navigate(homeUrl.href + '&updated=' + Date.now(), true);
  assert.equal(await evaluate("document.querySelector('#watch-continue-row button:first-child .home-progress-fill').style.width"), "20%");
  await evaluate("document.querySelector('#watch-rows-scroll').scrollTop = 600; document.querySelector('#search-toggle').click(); document.querySelector('#watch-toggle').click()");
  assert.equal(await evaluate("document.querySelector('#watch-rows-scroll').scrollTop"), 0, "Watch Home restores rows to the top");
  if (process.env.HORIZON_CAPTURE_DIR) {
    await mkdir(process.env.HORIZON_CAPTURE_DIR, { recursive: true });
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1440, height: 900 }]) {
      await send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false });
      await capture(join(process.env.HORIZON_CAPTURE_DIR, `watch-home-${viewport.width}x${viewport.height}.png`));
    }
    await send("Emulation.clearDeviceMetricsOverride");
  }
  await evaluate("localStorage.clear(); sessionStorage.clear()");
  await navigate(cleanUrl.href + '&search=' + Date.now());
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.textContent"), "A");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',repeat:true,bubbles:true}));");
  assert.equal(await evaluate("document.querySelector('#query').value"), "");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));");
  assert.equal(await evaluate("document.querySelector('#query').value"), "a");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Backspace',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.id"),
    await evaluate("matchMedia('(pointer: fine)').matches") ? "" : "query");
  await evaluate("document.querySelector('#query').value='South'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}));");
  await until("document.querySelector('#search-status').textContent === '1 result' && document.querySelectorAll('#results button').length === 1", "TV search results");
  await evaluate("document.querySelector('#keyboard-toggle').click()");
  assert.equal(await evaluate("document.querySelector('#keyboard').hidden"), true, "desktop can hide the TV keyboard");
  await evaluate("document.querySelector('#keyboard-toggle').click()");
  assert.equal(await evaluate("document.querySelector('#keyboard').hidden"), false, "keyboard can be reopened");
  await evaluate("document.querySelector('#search-toggle').focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.id"), "watch-toggle");
  for (const id of ["tv-toggle", "movies-toggle", "discover-toggle", "history-toggle"]) {
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));");
    assert.equal(await evaluate("document.activeElement.id"), id);
  }
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.id"), "settings-toggle");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.id"), "history-toggle");
  await evaluate("document.querySelector('#search-toggle').focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.id"), "query");
  await evaluate("document.querySelector('#query').focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));");
  const finePointer = await evaluate("matchMedia('(pointer: fine)').matches");
  assert.equal(await evaluate("document.activeElement.id === 'query'"), finePointer,
    "desktop text arrows stay native; TV arrows enter the on-screen keyboard");
  await evaluate("document.querySelectorAll('#keyboard-keys button')[5].focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.closest('#results') !== null"), true);
  assert.equal(await evaluate("document.querySelector('#keyboard').hidden"), false, "result focus keeps keyboard visible");
  assert.equal(await evaluate("document.activeElement.classList.contains('is-focused') && getComputedStyle(document.activeElement.querySelector('.poster-art')).outlineStyle === 'solid'"), true);
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.closest('#keyboard') !== null"), true);
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  assert.equal(await evaluate("document.querySelector('#query').value"), "", "first Back clears Search query");
  assert.equal(await evaluate("document.querySelectorAll('#results button').length"), 0, "first Back clears results");
  assert.equal(await evaluate("document.querySelector('#search-view').hidden || document.querySelector('#keyboard').hidden"), false);
  await evaluate("document.querySelector('#query').value='South'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  await until("document.querySelector('#results button')?.textContent.includes('South Park')", "search after Back clear");
  await evaluate(`window.HorizonSearchMock.title=(type,id)=>({type,id,title:'South Park',date:'1997-08-13',
    overview:'Four friends navigate life in the small town of South Park. This deliberately long synopsis checks that the details copy remains readable and never pushes the episode rail below the screen.',
    genres:['Animation','Comedy'],cast:['Trey Parker','Matt Stone'],creators:['Trey Parker','Matt Stone'],networks:['Comedy Central'],status:'Returning Series',originalLanguage:'en',rating:'TV-MA',episodeRuntime:22,backdrop:'/south-park-backdrop.jpg',poster:'/south-park-poster.jpg',
    seasons:[{number:13,count:14,name:'Season 13'},{number:14,count:14,name:'Season 14'}]});
    window.HorizonSearchMock.providers=()=>({link:'https://www.themoviedb.org/tv/2190/watch?locale=US',
      stream:[{id:531,name:'Paramount+ Essential',logo:'/paramount.jpg'},{id:532,name:'Paramount+ Premium',logo:'/paramount.jpg'},
        {id:9,name:'Amazon Prime Video',logo:'/prime.jpg'}],rent:[{id:531,name:'Paramount+',logo:'/paramount.jpg'}],free:[],buy:[]});
    window.HorizonSearchMock.season=(id,n)=>({number:n,episodes:n===13?[
      {number:1,title:'The Ring',date:'2009-03-11',still:'/episode-one.jpg'},
      {number:2,title:'The Coon',date:'2009-03-18',still:'/episode-two.jpg'},
      {number:3,title:'Margaritaville',date:'2009-03-25',still:'/episode-three.jpg'}]:[
      {number:1,title:'Episode 1',date:'2010-03-17',still:null}]});`);
  await evaluate("document.querySelector('#results button').click()");
  await until("document.querySelector('#detail-title').textContent === 'South Park' && document.querySelector('#detail-actions .detail-primary')?.textContent === 'Play S13 E1'", "TV details and episode routing");
  assert.equal(await evaluate("document.querySelector('#detail-art img')?.src.includes('/w1280/south-park-backdrop.jpg')"), true);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#detail-art img')).objectFit"), "cover");
  assert.equal(await evaluate("document.querySelector('#detail-summary').textContent.includes('deliberately long synopsis')"), true);
  assert.equal(await evaluate("document.querySelector('#detail-episode-section') === null && document.querySelector('#providers') === null"), true);
  assert.equal(await evaluate("document.querySelector('#detail-actions').textContent.includes('Episodes')"), true);
  assert.equal(await evaluate("document.querySelector('#detail-information').textContent.includes('Featured cast')"), true);
  await evaluate("document.querySelector('#details-back').focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
  assert.equal(await evaluate("document.activeElement.classList.contains('detail-primary')"), true,
    "Down from Back reaches the playback action rather than the Home rail");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))");
  assert.equal(await evaluate("document.activeElement.id"), "details-back");
  for (const viewport of [{ width: 1920, height: 1080 }, { width: 1440, height: 900 },
    { width: 1280, height: 720 }, { width: 1024, height: 720 }]) {
    await send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false });
    const geometry = await evaluate(`(() => { const h=innerHeight, view=document.querySelector('#details-view').getBoundingClientRect(),
      title=document.querySelector('#detail-title').getBoundingClientRect(), actions=document.querySelector('#detail-actions').getBoundingClientRect(),
      back=document.querySelector('#details-back').getBoundingClientRect();
      return {height:h, width:document.documentElement.scrollWidth, document:document.documentElement.scrollHeight,
        viewBottom:view.bottom, titleBottom:title.bottom, actionBottom:actions.bottom, backLeft:back.left}; })()`);
    assert.ok(geometry.document <= viewport.height, `no vertical page scroll at ${viewport.width}x${viewport.height}: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.width <= viewport.width, `no horizontal page scroll at ${viewport.width}x${viewport.height}: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.actionBottom < viewport.height && geometry.backLeft >= 0, `details actions fit at ${viewport.width}x${viewport.height}`);
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await evaluate("window.HorizonSearchCore.writeSubtitlePref(localStorage,'on')");
  await evaluate("document.querySelector('#details-back').click()");
  await until("history.state?.horizonWatchView === 'search'", "browser history returns to search");
  await evaluate(`window.__originalImageUrl=window.HorizonSearchCore.imageUrl;
    window.HorizonSearchCore.imageUrl=function(path){return path?'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=':''};
    document.querySelector('#results button').click()`);
  await until("document.querySelector('#detail-title').textContent === 'South Park'", "deterministic artwork fallback fixture");
  await evaluate("document.querySelector('#detail-art img').dispatchEvent(new Event('error'))");
  assert.equal(await evaluate("document.querySelector('#details-view').classList.contains('is-poster')"), true, "backdrop failure falls back to poster artwork");
  assert.equal(await evaluate("document.querySelector('#detail-art img').src.startsWith('data:image/gif')"), true);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#detail-art img')).objectFit"), "contain");
  await evaluate("document.querySelector('#detail-art img').dispatchEvent(new Event('error'))");
  assert.equal(await evaluate("document.querySelector('#detail-art img') === null && !document.querySelector('#details-view').classList.contains('has-art')"), true, "failed poster falls back to the no-art background");
  await evaluate("window.HorizonSearchCore.imageUrl=window.__originalImageUrl");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  assert.equal(await evaluate("document.querySelector('#details-view').hidden"), true);
  await until("history.state?.horizonWatchView === 'search'", "Escape completes browser history transition");
  await evaluate("document.querySelector('#results button').click()");
  await until("document.querySelector('#detail-title').textContent === 'South Park' && document.querySelector('#detail-actions').textContent.includes('Episodes')", "restored TV details");
  assert.equal(await evaluate("window.HorizonSearchCore.readSubtitlePref(localStorage)"), "on", "details navigation retains the stored subtitle preference");
  await evaluate("window.HorizonSearchCore.writeHistory(localStorage,window.HorizonSearchCore.item('tv',2190,'South Park',13,2,'off',100)); window.HorizonSearchCore.writeHistory(localStorage,window.HorizonSearchCore.item('tv',2190,'South Park',14,1,'off',200))");
  await evaluate("document.querySelector('#detail-actions .detail-secondary').click()");
  await until("document.querySelector('#seasons .is-current')?.dataset.season === '14' && document.querySelectorAll('#episode-list .episode-play').length === 1", "episodes open at the season watched last");
  await evaluate("document.querySelector('#seasons [data-season=\"13\"]').click()");
  await until("document.querySelectorAll('#seasons button').length === 2 && document.querySelectorAll('#episode-list .episode-play').length === 3", "episodes");
  assert.equal(await evaluate("document.querySelectorAll('#episode-list .episode-art').length"), 3);
  assert.equal(await evaluate("document.activeElement.id"), "season-selector-btn", "choosing a season returns to its menu button");
  await evaluate("document.activeElement.click()");
  assert.equal(await evaluate("document.activeElement.dataset.season"), "13");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
  assert.equal(await evaluate("document.activeElement.dataset.season"), "14");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))");
  assert.equal(await evaluate("document.activeElement.dataset.season"), "13");
  const focusBounds = await evaluate("(() => {const view=document.querySelector('#episodes-view').getBoundingClientRect(), back=document.querySelector('#season-selector-btn').getBoundingClientRect(), season=document.activeElement.getBoundingClientRect();return {viewLeft:view.left,backLeft:back.left,seasonLeft:season.left,viewRight:view.right,seasonRight:season.right}})()");
  assert.ok(focusBounds.backLeft - focusBounds.viewLeft >= 16 && focusBounds.seasonLeft - focusBounds.viewLeft >= 16
    && focusBounds.viewRight - focusBounds.seasonRight >= 16, "Season menu and its focus aura fit inside the episode viewport: " + JSON.stringify(focusBounds));
  await evaluate("document.querySelector('#episodes-back').click()");
  assert.equal(await evaluate("document.activeElement.id"), "details-back");
  await until("history.state?.horizonWatchView === 'details'", "episodes Back completes");
  await evaluate("document.querySelector('#details-back').click()");
  await until("document.querySelector('#details-view').hidden && ['search','watch'].includes(history.state?.horizonWatchView)", "details Back completes");
  await navigate(cleanUrl.href + '&movie=' + Date.now());
  await evaluate("document.querySelector('[data-filter=movie]').click()");
  await evaluate("document.querySelector('#query').value='Fight'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#query').focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));");
  await until("document.querySelector('#search-status').textContent === '1 result' && document.querySelector('#results button')?.textContent.includes('Fight Club')", "movie search result");
  await evaluate("document.querySelector('#results button').click()");
  await until("document.querySelector('#detail-title').textContent === 'Fight Club'", "movie details");
  assert.equal(await evaluate("document.querySelector('#detail-actions .detail-primary')?.textContent"), "Play movie");
  assert.equal(await evaluate("document.querySelector('#detail-episode-section') === null && document.querySelector('#providers') === null"), true);
  await evaluate("document.querySelector('#detail-actions .detail-primary').click()");
  await until("location.origin === 'https://horizon-video-lab-preview.ali-al-anbari.workers.dev' || location.href.startsWith('chrome-error:')", "movie player navigation");
  const movieLaunch = requests.find(url => url.includes("/player-overlay.html?type=movie&id=550"));
  assert.ok(movieLaunch, "movie uses Video Lab with TMDB movie ID");
  assert.equal(new URL(movieLaunch).searchParams.get("provider"), "vidbolt");
  const movieReturn = new URL(base); movieReturn.searchParams.set("return", "1");
  movieReturn.searchParams.set("type", "movie"); movieReturn.searchParams.set("id", "550");
  await send("Page.navigate", { url: movieReturn.href });
  await until("document.querySelector('#detail-title')?.textContent === 'Fight Club' && !document.querySelector('#details-view').hidden", "movie details restored");
  assert.equal(await evaluate("window.HorizonSearchCore.readHistory(localStorage).filter(row=>row.type==='movie'&&row.id===550).length"), 1);
  await evaluate("document.querySelector('#history-toggle').click()");
  await evaluate("document.querySelector('#history-list button').click()");
  await until("location.origin === 'https://horizon-video-lab-preview.ali-al-anbari.workers.dev' || location.href.startsWith('chrome-error:')", "movie History relaunch");
  assert.ok(requests.filter(url => url.includes("/player-overlay.html?type=movie&id=550")).length >= 2);
  await send("Page.navigate", { url: movieReturn.href });
  await until("document.querySelector('#detail-title')?.textContent === 'Fight Club' && !document.querySelector('#details-view').hidden", "movie details restored again");
  assert.equal(await evaluate("window.HorizonSearchCore.readHistory(localStorage).filter(row=>row.type==='movie'&&row.id===550).length"), 1, "movie History deduplicates starts");
  await evaluate("document.querySelector('#details-back').click()");
  await until("history.state?.horizonWatchView === 'history'", "movie Back follows browser navigation history");
  await evaluate("document.querySelector('#search-toggle').click()");
  await until("history.state?.horizonWatchView === 'search'", "search opens after History");
  await evaluate("window.HorizonSearchMock.title=()=>({type:'movie',id:550,title:'Fight Club',backdrop:'https://evil.example/image.jpg',poster:'/bad/path'}); document.querySelector('#results button').click()");
  await until("document.querySelector('#detail-title').textContent === 'Fight Club' && document.querySelector('#detail-actions .detail-primary')?.textContent === 'Play movie'", "malformed artwork details");
  assert.equal(await evaluate("document.querySelector('#detail-art img') === null"), true);
  await evaluate("document.querySelector('#details-back').click()");
  await until("history.state?.horizonWatchView === 'search'", "malformed artwork Back completes");
  await evaluate("window.HorizonSearchMock.search=()=>{throw Error('mock outage')}; document.querySelector('#query').value='outage'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}));");
  await until("document.querySelector('#search-status').textContent.includes('Search unavailable')", "search error state");
  assert.equal(await evaluate("document.querySelector('#results button').textContent"), "Retry");
  await evaluate("window.HorizonSearchMock.search=(q)=>q==='slow' ? new Promise(resolve=>setTimeout(()=>resolve({results:[{type:'tv',id:2190,title:'Stale result'}]}),400)) : {results:[{type:'movie',id:550,title:'Fresh result'}]}; document.querySelector('#query').value='slow'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}));");
  await until("document.querySelector('#search-status').textContent === 'Searching…'", "slow search started");
  await evaluate("document.querySelector('#query').value='fresh'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}));");
  await until("document.querySelector('#results button')?.textContent.includes('Fresh result')", "fresh result replaces pending search");
  assert.equal(await evaluate("document.querySelector('#results').textContent.includes('Stale result')"), false);
  await evaluate("window.HorizonSearchMock.search=()=>({results:[{type:'tv',id:1,title:'Southbound',popularity:1},{type:'movie',id:2,title:'Southpaw',popularity:15},{type:'tv',id:3,title:'South Park',popularity:200},{type:'movie',id:4,title:'The South',popularity:500}]}); document.querySelector('[data-filter=all]').click(); document.querySelector('#query').value='sout'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  await until("document.querySelectorAll('#results button').length === 4", "ranked search results");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#results button .poster-meta strong'),e=>e.textContent)"),
    ["South Park", "Southpaw", "Southbound", "The South"]);
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await evaluate("window.HorizonSearchMock.search=()=>({results:Array.from({length:9},(_,i)=>({type:'tv',id:1000+i,title:'Grid '+(i+1),date:'2025-01-01',poster:null,backdrop:null}))}); document.querySelector('#query').value='grid'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}));");
  await evaluate("if (document.querySelector('#keyboard').hidden) document.querySelector('#keyboard-toggle').click()");
  await until("document.querySelector('#search-status').textContent === '9 results' && document.querySelectorAll('#results button').length === 9", "landscape result grid");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#results')).gridTemplateColumns.split(' ').length"), 5);
  assert.equal(await evaluate("document.querySelector('#results .art-fallback').textContent"), "Grid 1");
  await evaluate("document.querySelector('#results button').focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.dataset.mediaId"), "1001");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.dataset.mediaId"), "1006");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.dataset.mediaId"), "1005");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));");
  assert.equal(await evaluate("document.activeElement.closest('#keyboard') !== null"), true);
  await evaluate("localStorage.setItem(window.HorizonSearchCore.HISTORY_KEY,JSON.stringify({version:1,items:[{type:'tv',id:2190,title:'South Park',season:13,episode:2,subtitle:'on',at:100}]})); sessionStorage.setItem(window.HorizonSearchCore.STATE_KEY,JSON.stringify({version:1,view:'episodes',filter:'tv',query:'South',type:'tv',id:2190,season:13,subtitle:'on'}));");
  const returnUrl = new URL(base);
  returnUrl.searchParams.set("return", "1"); returnUrl.searchParams.set("showId", "2190");
  returnUrl.searchParams.set("season", "13"); returnUrl.searchParams.set("episode", "3");
  returnUrl.searchParams.set("sub", "off");
  await send("Page.navigate", { url: returnUrl.href });
  await until("!document.querySelector('#episodes-view')?.hidden && document.querySelector('#episode-list [data-episode=\"3\"]')", "return to episode selection");
  assert.equal(await evaluate("JSON.parse(localStorage.getItem(window.HorizonSearchCore.HISTORY_KEY)).items[0].episode"), 3);
  assert.equal(await evaluate("document.querySelectorAll('#episode-list .episode-progress').length"), 0);
  assert.equal(await evaluate("JSON.parse(localStorage.getItem(window.HorizonSearchCore.HISTORY_KEY)).items[0].subtitle"), "off");
  await evaluate("document.querySelector('#episodes-back').click()");
  assert.equal(await evaluate("window.HorizonSearchCore.readSubtitlePref(localStorage)"), "off");
  assert.equal(await evaluate("document.activeElement.id"), "details-back");
  await until("history.state?.horizonWatchView === 'details'", "returned episode Back completes");
  // Page.navigate created an artificial external-player history entry for this fixture.
  // Start the next Search scenario from a fresh Watch document.
  await navigate(cleanUrl.href + '&return-search=' + Date.now());
  await evaluate("window.HorizonSearchMock.title=(type,id)=>new Promise(resolve=>setTimeout(()=>resolve({type,id,title:'South Park',date:'1997-08-13',seasons:[{number:13,name:'Season 13'}]}),150)); document.querySelector('#query').value='South'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}));");
  await until("document.querySelector('#results button')?.textContent.includes('South Park')", "search after return");
  await evaluate("document.querySelector('#results button').click(); document.querySelector('#detail-actions .detail-secondary').click()");
  await until("document.querySelector('#episode-status').textContent === 'Loading season metadata…'", "early episode browsing waits for metadata");
  await until("document.querySelector('#episode-list [data-episode=\"3\"]')", "early episode browsing recovers");
  await evaluate("localStorage.setItem(window.HorizonSearchCore.HISTORY_KEY,JSON.stringify({version:2,items:[{type:'tv',id:2190,title:'South Park',season:13,episode:2,subtitle:'on',at:100},{type:'tv',id:2190,title:'South Park',season:13,episode:3,subtitle:'off',at:300},{type:'movie',id:550,title:'Fight Club',at:200}]})); sessionStorage.clear()");
  const historyUrl = new URL(base); historyUrl.searchParams.set("run", "history-" + Date.now());
  await navigate(historyUrl.href);
  await evaluate("document.querySelector('#history-toggle').click()");
  assert.equal(await evaluate("document.querySelectorAll('#history-list button').length"), 2);
  assert.match(await evaluate("document.querySelector('#history-list button').getAttribute('aria-label')"), /S13 E3/);
  assert.equal(await evaluate("window.HorizonSearchCore.readHistory(localStorage).length"), 3, "grouping leaves episode records intact");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  assert.equal(await evaluate("document.querySelector('#search-view').hidden"), false);
  await evaluate("document.querySelector('#history-toggle').click(); document.querySelector('#history-list button').click()");
  await until("location.origin === 'https://horizon-video-lab-preview.ali-al-anbari.workers.dev' || location.href.startsWith('chrome-error:')", "History player navigation");
  const historyPlayer = requests.findLast(url => url.startsWith("https://horizon-video-lab-preview.ali-al-anbari.workers.dev/player-overlay.html?")
    && url.includes("showId=2190"));
  assert.ok(historyPlayer);
  assert.equal(new URL(historyPlayer).searchParams.get("episode"), "3");
  assert.equal(new URL(historyPlayer).searchParams.get("provider"), "vidbolt");
  await send("Page.navigate", { url: historyUrl.href });
  await until("document.activeElement?.id === 'watch-toggle' && !!window.HorizonUniversalSearch", "Watch after history launch");
  await evaluate("document.querySelector('#history-toggle').click(); document.querySelector('#history-clear').click(); document.querySelector('#history-clear').click()");
  assert.equal(await evaluate("[...document.querySelectorAll('#history-list button')].filter(button => button.offsetParent).length"), 0, "Clear History removes grouped cards");
  assert.equal(await evaluate("window.HorizonSearchCore.readHistory(localStorage).length"), 0, "Clear History removes underlying starts");
  await evaluate("sessionStorage.clear(); localStorage.clear()");
  const searchCheck = new URL(base); searchCheck.searchParams.set("run", "search-efficiency-" + Date.now());
  await navigate(searchCheck.href);
  await evaluate("window.__searchCalls=[]; const oldSearch=window.HorizonSearchMock.search; window.HorizonSearchMock.search=(q,t)=>{window.__searchCalls.push(q); return oldSearch(q,t)}; document.querySelector('#query').value='S'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  assert.equal(await evaluate("window.__searchCalls.length"), 0);
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  await until("document.querySelector('#search-status').textContent === '2 results'", "explicit one-character search");
  assert.equal(await evaluate("window.__searchCalls.join(',')"), "S");
  await evaluate("document.querySelector('#query').value='So'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#query').value='Sou'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  assert.equal(await evaluate("window.__searchCalls.length"), 1);
  await until("window.__searchCalls.length === 2 && document.querySelector('#search-status').textContent === '1 result'", "one debounced request");
  assert.equal(await evaluate("window.__searchCalls[1]"), "Sou");
  await evaluate("document.querySelector('#query').value='South'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  await until("window.__searchCalls.length === 3 && document.querySelector('#search-status').textContent === '1 result'", "new query request");
  await evaluate("document.querySelector('#query').value='Sou'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  await until("document.querySelector('#search-status').textContent === '1 result'", "cached query response");
  assert.equal(await evaluate("window.__searchCalls.length"), 3);
  const rateUrl = new URL(base); rateUrl.searchParams.set("mock", "0");
  await evaluate("sessionStorage.clear()");
  await navigate(rateUrl.href);
  await evaluate("window.__rateCalls=0; window.fetch=()=>{window.__rateCalls++; return Promise.resolve(new Response(JSON.stringify({error:'rate_limited'}),{status:429,headers:{'Retry-After':'7'}}))}; document.querySelector('#query').value='South'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  await until("document.querySelector('#search-status').textContent.includes('rate limited')", "rate limit feedback");
  assert.match(await evaluate("document.querySelector('#search-status').textContent"), /7 seconds/);
  assert.equal(await evaluate("window.__rateCalls"), 1);
  await evaluate("sessionStorage.clear()");
  await navigate(rateUrl.href);
  await evaluate("window.__signals=[]; window.fetch=(path,options)=>{window.__signals.push(options.signal); const name=String(path).includes('slow')?'Slow result':'Fast result'; if(name==='Slow result') return new Promise(resolve=>{window.__releaseSlow=()=>resolve(new Response(JSON.stringify({results:[{type:'tv',id:2190,title:name}]}),{status:200}))}); return Promise.resolve(new Response(JSON.stringify({results:[{type:'tv',id:2190,title:name}]}),{status:200}))}; document.querySelector('#query').value='slow'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  await until("window.__signals.length === 1", "slow request starts");
  await evaluate("document.querySelector('#query').value='fast'; document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))");
  assert.equal(await evaluate("window.__signals[0].aborted"), true);
  await until("document.querySelector('#results button')?.textContent.includes('Fast result')", "new request wins");
  await evaluate("window.__releaseSlow()");
  assert.equal(await evaluate("document.querySelector('#results').textContent.includes('Slow result')"), false);

  if (process.env.HORIZON_CAPTURE_DIR && process.env.HORIZON_DETAIL_BACKDROP && process.env.HORIZON_DETAIL_POSTER) {
    const captureDir = process.env.HORIZON_CAPTURE_DIR;
    await mkdir(captureDir, { recursive: true });
    const backdrop = "data:image/jpeg;base64," + (await readFile(process.env.HORIZON_DETAIL_BACKDROP)).toString("base64");
    const posterImage = "data:image/jpeg;base64," + (await readFile(process.env.HORIZON_DETAIL_POSTER)).toString("base64");
    async function openVisualTitle(queryText, fields) {
      await navigate(base + (base.includes("?") ? "&" : "?") + "visual=" + encodeURIComponent(queryText) + Date.now());
      await evaluate("localStorage.clear(); sessionStorage.clear();");
      await navigate(base + (base.includes("?") ? "&" : "?") + "visual=" + encodeURIComponent(queryText) + Date.now() + "b");
      await evaluate(`window.HorizonSearchMock.search=()=>({results:[Object.assign({type:'tv',id:76479,title:'The Boys',
        date:'2019-07-26',overview:'The world is on the brink as Butcher and the Boys confront a growing threat at the highest levels of power.',
        backdrop:null,poster:null},${JSON.stringify(fields)})]});
        window.HorizonSearchMock.title=()=>Object.assign({type:'tv',id:76479,title:'The Boys',date:'2019-07-26',
          overview:'The world is on the brink as Butcher and the Boys confront a growing threat at the highest levels of power.',
          genres:['Action','Drama'],seasons:[{number:1,count:8,name:'Season 1'},{number:2,count:8,name:'Season 2'},
            {number:3,count:8,name:'Season 3'},{number:4,count:8,name:'Season 4'}],backdrop:null,poster:null},${JSON.stringify(fields)});
        window.HorizonSearchMock.providers=()=>({link:'https://www.themoviedb.org/tv/76479/watch?locale=US',
          stream:[{id:9,name:'Prime Video',logo:null}],free:[],rent:[],buy:[]});
        window.HorizonSearchMock.season=()=>({number:4,episodes:[
          {number:1,title:'Department of Dirty Tricks',date:'2024-06-13',still:null},
          {number:2,title:'Life Among the Septics',date:'2024-06-13',still:null},
          {number:3,title:'We’ll Keep the Red Flag Flying',date:'2024-06-20',still:null},
          {number:4,title:'Wisdom of the Ages',date:'2024-06-27',still:null}]});
        window.HorizonSearchCore.writeHistory(localStorage,window.HorizonSearchCore.item('tv',76479,'The Boys',4,1,'off',Date.now()));
        document.querySelector('#query').value=${JSON.stringify(queryText)};
        document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}));`);
      await until("document.querySelector('#results button')?.textContent.includes('The Boys')", "visual QA title result");
      await evaluate("document.querySelector('#results button').click()");
      await until("document.querySelector('#detail-title').textContent === 'The Boys' && document.querySelector('#detail-actions').textContent.includes('Episodes')", "visual QA details and episodes");
      if (fields.backdrop) {
        await evaluate("document.querySelector('#detail-art img').src=" + JSON.stringify(backdrop));
        await evaluate("document.querySelector('#detail-art img').decode()");
      } else if (fields.poster) {
        await evaluate("document.querySelector('#detail-art img').src=" + JSON.stringify(posterImage));
        await evaluate("document.querySelector('#detail-art img').decode()");
      }
      await evaluate("document.querySelector('.detail-primary').focus()");
    }
    await openVisualTitle("BoysBackdrop", { backdrop: "/qa-boys-backdrop.jpg", poster: "/qa-boys-poster.jpg" });
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1536, height: 960 }, { width: 1024, height: 768 }]) {
      await send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false });
      const focusStyle = await evaluate("(() => {const e=document.querySelector('.detail-primary');e.focus();const s=getComputedStyle(e);return {focused:document.activeElement===e,outline:s.outline,boxShadow:s.boxShadow}})()");
      assert.ok(focusStyle.focused && focusStyle.outline.includes("solid"),
        `primary action has a visible outline before screenshot capture: ${JSON.stringify(focusStyle)}`);
      const state = await evaluate(`(() => ({height:innerHeight,scroll:document.documentElement.scrollHeight,
        title:document.querySelector('#detail-title').getBoundingClientRect().bottom,
        action:document.querySelector('#detail-actions').getBoundingClientRect().bottom}))()`);
      assert.ok(state.scroll <= viewport.height && state.action <= viewport.height,
        `visual QA fits at ${viewport.width}x${viewport.height}`);
      await capture(join(captureDir, `horizon-show-details-${viewport.width}x${viewport.height}.png`));
    }
    await openVisualTitle("BoysPoster", { poster: "/qa-boys-poster.jpg" });
    await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await capture(join(captureDir, "horizon-show-details-poster-only.png"));
    await openVisualTitle("BoysNoArt", {});
    await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await capture(join(captureDir, "horizon-show-details-no-art.png"));
    await evaluate(`document.querySelector('#detail-title').textContent='The Incredibly Long Fictional Title for a Drama Series';
      document.querySelector('#detail-summary').textContent='This synopsis is intentionally very long so the preview can confirm readable clipping, stable hierarchy and a one-screen layout even for unusually verbose source metadata. The artwork area remains clear, the actions stay reachable, and the information section remains visible.';
      document.querySelector('.detail-primary').focus();`);
    await send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
    await capture(join(captureDir, "horizon-show-details-long-copy-1024x768.png"));
  }
  assert.deepEqual(errors.map(value => value.exception?.description || value.text), []);
  console.log("Browser E2E passed: keyboard/repeat guard, explicit short search, debounce/cache/abort/stale response, 429 feedback, cinematic details, seasons, player return/history/subtitle, movie capability.");
} finally { socket.close(); }
