'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { createPackage, generateKeyPair, verifyPackage, releaseVersion } = require('@wusing-ktv/song-source-sdk');
const { verifyAssets, latestPublished, checkNext } = require('@wusing-ktv/song-source-sdk/release.cjs');
const { bundleScript, buildVariant } = require('./build.cjs');

const script = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
const manifest = { ...require('./manifest.json'), versionCode: 1, buildCommit: 'local' };
const fallbackTracks = { original: 0, accompaniment: 1 };
const guest = { Cookie: undefined, UserId: 0 };
const fixtureCookie = 'fixture=not-a-real-session';
const fixturePassword = 'fixture-password-not-real';
const fixtureTrack = { SongNumber: '0000000000000072', SongName: '歌曲', SingerName: '歌手', Version: 'Live', LanguageName: '国语' };

function ok(value, setCookie = []) { return { status: 200, body: JSON.stringify(value), setCookie }; }

function setup(respond = () => { throw new Error('Unexpected request'); }, vocalLayouts, variant) {
  let transient = null;
  const calls = [];
  const api = {
    get() { throw new Error('Plugin should not read persistent values'); },
    set() { throw new Error('Plugin should not store credentials or session data'); },
    getSession: () => transient,
    setSession: value => { transient = value; },
    request: request => {
      const spec = JSON.parse(request);
      const form = new URLSearchParams(spec.body);
      const call = { ...spec, command: form.get('CMD'), version: form.get('VER'), params: JSON.parse(form.get('PARAMS')) };
      calls.push(call);
      return JSON.stringify(respond(call));
    }
  };
  function run(entry, input) {
    const plugin = vm.createContext({});
    vm.runInContext(bundleScript(script, vocalLayouts, variant), plugin);
    return JSON.parse(JSON.stringify(plugin[entry](input, api)));
  }
  const settings = (event = null, values = {}) => run('settings', { event, values });
  const search = (text, values = {}) => run('search', { text, offset: 0, limit: 10, ...values });
  return { api, calls, run, settings, search };
}

test('empty song searches do not make a request', () => {
  const pilot = setup();
  for (const text of ['', '   ']) {
    assert.deepEqual(pilot.search(text), { songs: [], total: 0 });
  }
  assert.equal(pilot.calls.length, 0);
});

test('the plugin owns all local query selection without contacting the online service', () => {
  const pilot = setup();
  const queries = [];
  pilot.api.getSession = () => { throw new Error('local directory must not inspect the user session'); };
  pilot.api.queryCatalog = request => {
    const query = JSON.parse(request);
    queries.push(query);
    if (query.collection === 'singers') return JSON.stringify({ singers: [{ singerId: '11', name: '歌手' }], total: 1 });
    if (query.collection === 'charts') return JSON.stringify({ charts: [{ chartId: 'hot' }] });
    return JSON.stringify({ songs: [{ trackId: '72', title: '本地曲目' }], total: 1 });
  };
  const page = { catalogMode: 'local', offset: 0, limit: 10 };
  assert.equal(pilot.search('Pinyin', { ...page, language: '国语', includeSingerPinyin: true }).songs[0].trackId, '72');
  assert.equal(pilot.search('精确匹配', { ...page, exactTitle: true }).total, 1);
  assert.equal(pilot.run('singers', { ...page, query: 'GS', area: '中国', type: '男' }).singers[0].singerId, '11');
  assert.equal(pilot.run('singerSongs', { ...page, singerId: '11', name: '歌手' }).total, 1);
  assert.equal(pilot.run('singerSongs', { ...page, singerId: null, name: '歌手' }).total, 1);
  assert.equal(pilot.run('charts', { catalogMode: 'local' }).charts[0].chartId, 'hot');
  assert.equal(pilot.run('chartSongs', { ...page, chartId: 'hot', offset: 12 }).songs[0].title, '本地曲目');
  assert.deepEqual(queries, [
    { collection: 'songs', text: 'Pinyin', fields: ['title', 'singer', 'initials', 'pinyin', 'id'],
      linkedSingerFields: ['name', 'initials', 'pinyin'], language: '国语', offset: 0, limit: 10 },
    { collection: 'songs', titleEquals: '精确匹配', offset: 0, limit: 10 },
    { collection: 'singers', text: 'GS', fields: ['name', 'initials', 'pinyin'], areas: ['大陆', '港台', '中国'], type: '男', offset: 0, limit: 10 },
    { collection: 'songs', singerId: '11', offset: 0, limit: 10 },
    { collection: 'singers', text: '歌手', fields: ['name', 'initials', 'pinyin'], offset: 0, limit: 128 },
    { collection: 'songs', singerId: '11', offset: 0, limit: 10 },
    { collection: 'charts' },
    { collection: 'songs', chartId: 'hot', offset: 12, limit: 10 }
  ]);
  assert.equal(pilot.calls.length, 0);
});

test('ordinary song titles search with no pilot prefix', () => {
  const pilot = setup(call => {
    assert.equal(call.command, 'GET_SONGS');
    assert.deepEqual(call.params.Filter, { Name: '一首歌' });
    return ok({ Count: 1, List: [fixtureTrack] });
  });
  assert.equal(pilot.search('一首歌').songs[0].trackId, fixtureTrack.SongNumber);
});

test('guest song search uses the built-in request shape and keeps string IDs across pages', () => {
  const songs = Array.from({ length: 55 }, (_, index) => ({ ...fixtureTrack, SongNumber: String(index).padStart(16, '0') }));
  const pilot = setup(call => {
    assert.equal(call.url, 'http://app.ige8.net/cloud.php');
    assert.equal(call.method, 'POST');
    assert.equal(call.bodyFormat, 'form');
    assert.equal(call.httpsOnly, false);
    assert.equal(call.followRedirects, false);
    assert.deepEqual({ Cookie: call.headers.Cookie, UserId: call.params.UserId }, guest);
    assert.equal(call.command, 'GET_SONGS');
    assert.equal(call.version, '6');
    assert.deepEqual(call.params.Filter, { Singer: '王 & 李 +' });
    const { PageNo, PageSize } = call.params.Page;
    return ok({ Page: { RecordCount: '55' }, List: songs.slice((PageNo - 1) * PageSize, PageNo * PageSize) });
  });
  const result = pilot.search(' 王 & 李 + ', { singerOnly: true, offset: 47, limit: 9 });
  assert.equal(result.total, 55);
  assert.deepEqual(result.songs.map(song => song.trackId), songs.slice(47).map(song => song.SongNumber));
  assert.deepEqual(result.songs[0], {
    trackId: '0000000000000047', title: '歌曲', singer: '歌手', language: '国语', version: 'Live', vocalLayout: { fallbackTracks }
  });
  assert.deepEqual(pilot.calls.map(call => call.params.Page.PageNo), [1, 2]);
});

test('a 49-row tenth page and an empty middle page do not hide matches or shift the next upstream page', () => {
  const pilot = setup(({ params }) => {
    const { PageNo, PageSize } = params.Page;
    assert.equal(PageSize, 50);
    const length = PageNo === 10 ? 49 : PageNo === 12 ? 0 : 50;
    const List = Array.from({ length }, (_, i) => ({ ...fixtureTrack, SongNumber: String(PageNo * 100 + i),
      SongName: i < (PageNo === 1 ? 6 : PageNo === 11 ? 1 : 0) ? '歌曲' : '同名变体' }));
    return ok({ Page: { RecordCount: 1000, PageCount: 20 }, List });
  });
  let cursor = null;
  const ids = [];
  for (let page = 1; page <= 20; page++) {
    const result = pilot.search('歌曲', { limit: 50, cursor, exactTitle: true });
    if (page === 1) assert.equal(result.songs.length, 6);
    if (page === 10 || page === 12) assert.equal(result.songs.length, 0);
    assert.equal(result.hasMore, page < 20);
    ids.push(...result.songs.map(row => row.trackId));
    cursor = result.nextCursor;
  }
  assert.deepEqual(ids, ['100', '101', '102', '103', '104', '105', '1100']);
  assert.deepEqual(pilot.calls.map(call => call.params.Page.PageNo), Array.from({ length: 20 }, (_, i) => i + 1));
  const legacy = pilot.search('歌曲', { offset: 499, limit: 2 });
  assert.equal(legacy.total, 949);
  assert.deepEqual(legacy.songs.map(row => row.trackId), ['1100', '1101']);
});

test('same-name singers keep separate IDs and selection only calls the chosen package', () => {
  const pilot = setup(({ command, params }) => command === 'GET_PACGS' ? ok({ Count: 3, List: [
    { SingerId: 'a2', SingerName: '歌手' }, { SingerId: 'b7', SingerName: '歌手' }, { SingerId: 'a3', SingerName: '歌手组合' },
  ] }) : ok({ Count: 1, List: [{ ...fixtureTrack, SongNumber: params.Filter.Package.Id === 'a2' ? '222' : '777' }] }));
  const input = { name: '歌手', cursor: null, limit: 24 };
  const result = pilot.run('singerSongs', input);
  assert.deepEqual(result.songs, []);
  assert.equal(result.hasMore, false);
  assert.deepEqual(result.singerChoices.map(row => row.singerId), ['a2', 'b7']);
  assert.equal(pilot.calls.length, 1);
  assert.equal(pilot.run('singerSongs', { ...input, singerId: 'b7' }).songs[0].trackId, '777');
  assert.deepEqual(pilot.calls.at(-1).params.Filter.Package, { Type: 1, Id: 'b7' });
});

test('chart ranks count original rows across short and empty pages, including repeated recordings', () => {
  const lists = [['41', '42', '41'], [], [null, '45']];
  const pilot = setup(({ params }) => {
    assert.deepEqual(params.Filter.Package, { Type: 4, Id: 'chart1' });
    return ok({ Page: { PageCount: 3 }, List: lists[params.Page.PageNo - 1].map(SongNumber => SongNumber && ({ ...fixtureTrack, SongNumber })) });
  });
  const request = { chartId: 'chart1', limit: 2 };
  const expected = [['41', 1], ['42', 2], ['41', 3], ['chart-slot:chart1:4', 4], ['45', 5]];
  let cursor = null;
  const rows = [];
  do {
    const page = pilot.run('chartSongs', { ...request, cursor });
    rows.push(...page.songs.map(song => [song.trackId, song.rank]));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(rows, expected);
  const legacy = pilot.run('chartSongs', { ...request, offset: 2 });
  assert.equal(legacy.total, 5);
  assert.deepEqual(legacy.songs.map(song => [song.trackId, song.rank]), expected.slice(2, 4));
  assert.deepEqual([legacy.songs[1].id, legacy.songs[1].playability], [null, 'unavailable']);
  const before = pilot.calls.length;
  assert.deepEqual(pilot.run('prepare', { trackId: legacy.songs[1].trackId }), { httpError: 404 });
  assert.equal(pilot.calls.length, before);
});

test('address throttling is returned to the source queue once, never for a denied song right', () => {
  for (const status of [403, 429]) {
    const pilot = setup(() => ({ status, body: '', retryAfter: '90' }));
    assert.deepEqual(pilot.run('prepare', { trackId: '20051647' }), { httpError: status, retryAfter: '90' });
    assert.equal(pilot.calls.length, 1);
    assert.equal(pilot.calls[0].params.UserId, 0);
  }
  assert.ok(!manifest.capabilities.includes('offlineSaving'));
  const denied = setup(() => ok({ Rights: { Code: 403 } }));
  assert.throws(() => denied.run('prepare', { trackId: '20051274' }), /未授予/);
  assert.equal(denied.calls.length, 1);
  const expired = setup(() => ({ status: 403, body: 'Session expired', retryAfter: '90' }));
  expired.api.setSession(JSON.stringify({ userId: 23, cookies: [] }));
  const expiredFailure = expired.run('prepare', { trackId: '20051274' });
  assert.equal(expiredFailure.httpError, 401);
  assert.match(expiredFailure.userMessage, /重新登录/);
  assert.equal(expired.calls.length, 1);
  const interrupted = setup(() => ({ status: 0, body: '', transientError: true }));
  assert.deepEqual(interrupted.run('prepare', { trackId: '20051647' }), { transientError: true });
  assert.equal(interrupted.calls.length, 1);
  assert.equal(interrupted.calls[0].reportTransientErrors, true);
});

test('iGeba itself decides which transport failures need a fresh address after sixty seconds', () => {
  assert.equal(manifest.mediaRetry, true);
  const pilot = setup();
  const retry = { retry: true, cooldownSeconds: 60 };
  for (const status of [403, 408, 429, 500, 502, 503, 504]) {
    assert.deepEqual(pilot.run('onMediaFailure', { kind: 'http', status, reason: '' }), retry);
  }
  assert.deepEqual(pilot.run('onMediaFailure', { kind: 'http', status: 403, reason: 'Forbidden:Url Expired' }), retry);
  assert.deepEqual(pilot.run('onMediaFailure', { kind: 'network', transient: true }), retry);
  for (const failure of [{ kind: 'network', transient: false }, { kind: 'http', status: 401 },
    { kind: 'http', status: 403, reason: 'Session expired' }, { kind: 'http', status: 403, reason: '登录状态已失效' }, { kind: 'http', status: 404 }]) {
    assert.deepEqual(pilot.run('onMediaFailure', failure), { retry: false });
  }
  assert.equal(pilot.calls.length, 0);
});

test('guest media lookup enforces rights and returns bounded HTTP or HTTPS media only', () => {
  let response = ok({ Rights: { Code: '0', Reason: '未登录' }, VoiceChannel: '2', FileUrl: 'http://media.example.test/track.mkv?opaque=value' });
  const pilot = setup(call => {
    assert.equal(call.url, 'http://app.ige8.net/telnet.php');
    assert.equal(call.httpsOnly, false);
    assert.equal(call.followRedirects, false);
    assert.equal(call.headers.Cookie, undefined);
    assert.equal(call.command, 'GET_SONGADDR');
    assert.equal(call.version, '10.0');
    assert.deepEqual(call.params, { SongNumber: fixtureTrack.SongNumber, UserId: 0 });
    return response;
  });
  const input = { trackId: fixtureTrack.SongNumber };
  const media = pilot.run('prepare', input);
  assert.deepEqual(media, { url: 'http://media.example.test/track.mkv?opaque=value', range: 'bounded', voiceChannel: 2, vocalLayout: { fallbackTracks } });
  response = ok({ Rights: { Code: 0, Reason: '未登录' }, FileUrl: '' });
  const failure = pilot.run('prepare', input);
  assert.equal(failure.httpError, 401);
  assert.match(failure.userMessage, /i歌霸账号.*登录/);
  assert.deepEqual(pilot.run('onMediaFailure', { kind: 'http', status: 401 }), { retry: false });
  for (const invalid of ['', 'https://name@cdn.example.test/a', 'file:///a', 'https://cdn.example.test/a#b']) {
    response = ok({ Rights: { Code: 1 }, FileUrl: invalid });
    assert.throws(() => pilot.run('prepare', input), /未提供媒体/);
  }
  response = ok({ Rights: { Code: 403, Reason: fixtureCookie }, FileUrl: 'https://cdn.example.test/track.mkv' });
  assert.throws(() => pilot.run('prepare', input), error => /未授予/.test(error.message) && !error.message.includes(fixtureCookie));
  assert.throws(() => pilot.run('prepare', { trackId: 'igeba:song:72' }), /曲目 ID/);
});

test('unverified VoiceChannel values are not positions or proof that accompaniment is missing', () => {
  for (const channel of [undefined, '0', '1', 2, 9]) {
    const pilot = setup(call => call.command === 'GET_SONGADDR' ?
      ok({ VoiceChannel: channel, Rights: { Code: 0 }, FileUrl: 'https://media.example.test/test.mkv' }) :
      ok({ Count: 1, List: [{ ...fixtureTrack, VoiceChannel: channel }] }));
    assert.deepEqual(pilot.search('歌曲').songs[0].vocalLayout, { fallbackTracks });
    assert.deepEqual(pilot.run('prepare', { trackId: fixtureTrack.SongNumber }).vocalLayout, { fallbackTracks });
  }
});

test('verified per-ID positions survive every directory and take precedence over a verified code', () => {
  const tracks = { original: 1, accompaniment: 0 };
  const corrections = { songs: { [fixtureTrack.SongNumber]: { tracks } }, voiceChannels: { 42: { tracks: fallbackTracks } } };
  const pilot = setup(call => call.command === 'GET_SONGADDR' ?
    ok({ VoiceChannel: '42', Rights: { Code: 0 }, FileUrl: 'https://media.example.test/test.mkv' }) :
    ok({ Count: 1, List: [{ ...fixtureTrack, VoiceChannel: 42 }] }), corrections);
  pilot.api.queryCatalog = () => JSON.stringify({ total: 1, songs: [{ trackId: fixtureTrack.SongNumber, title: '歌曲' }] });
  for (const catalogMode of ['online', 'local']) {
    for (const entry of ['search', 'chartSongs', 'singerSongs']) {
      const result = pilot.run(entry, { text: '歌曲', chartId: '01', singerId: '02', offset: 0, limit: 1, catalogMode });
      assert.deepEqual(result.songs[0].vocalLayout, { tracks, fallbackTracks });
    }
  }
  assert.deepEqual(pilot.run('prepare', { trackId: fixtureTrack.SongNumber }).vocalLayout, { tracks, fallbackTracks });
  assert.deepEqual(pilot.run('prepare', { trackId: '72' }).vocalLayout, { tracks: fallbackTracks, fallbackTracks });
});

test('account login sends credentials to the fixed HTTP service, renders no secrets and is isolated', () => {
  let failedSwitch = false;
  const pilot = setup(call => {
    if (call.command === 'DO_LOGIN') {
      assert.equal(call.url, 'http://app.ige8.net/telnet.php');
      assert.equal(call.followRedirects, false);
      assert.equal(call.httpsOnly, false);
      assert.equal(call.headers.Cookie, undefined);
      assert.equal(call.params.UserName, 'fixture-user');
      assert.equal(call.params.Password, fixturePassword);
      if (failedSwitch) return ok({ Code: '-1' });
      return ok({ Code: '1', UserInfo: { UserId: '23', NickName: '测试昵称' } }, [
        fixtureCookie + '; Path=/; Secure; HttpOnly',
        'telnet=only-telnet; Path=/telnet.php; Secure',
        'ignored=other-host; Domain=example.test; Path=/',
        'expired=old; Max-Age=0; Path=/'
      ]);
    }
    if (call.command === 'GET_SONGADDR') {
      assert.equal(call.url, 'http://app.ige8.net/telnet.php');
      assert.equal(call.httpsOnly, false);
      assert.equal(call.followRedirects, false);
      assert.equal(call.headers.Cookie, fixtureCookie + '; telnet=only-telnet');
      return ok({ Rights: { Code: 0 }, FileUrl: 'https://cdn.example.test/track.mkv' });
    }
    return ok({ Count: 0, List: [] });
  });
  const guestPage = pilot.settings();
  assert.deepEqual(pilot.run('getAccount', {}), { account: null });
  assert.match(JSON.stringify(guestPage), /游客/);
  assert.deepEqual(guestPage.menu, manifest.settingsMenu);
  assert.equal(guestPage.actionResult.status, 'unchanged');
  assert.ok(!guestPage.children.some(control => control.style === 'segments'));
  assert.ok(guestPage.children.some(control => control.type === 'password'));
  assert.ok(!guestPage.children.some(control => control.action === 'logout'));
  assert.equal(pilot.calls.length, 0);
  const loginPage = pilot.settings('login', { account: ' fixture-user ', password: fixturePassword });
  assert.equal(loginPage.actionResult.status, 'updated');
  assert.ok(!loginPage.dismiss);
  assert.deepEqual(loginPage.menu, { title: 'i歌霸账号', value: '已登录 · 测试昵称' });
  assert.deepEqual(pilot.run('getAccount', {}), { account: { name: '测试昵称' } });
  const rendered = JSON.stringify(loginPage);
  assert.ok(!rendered.includes(fixtureCookie) && !rendered.includes(fixturePassword) && !rendered.includes('fixture-user'));
  assert.ok(!pilot.api.getSession().includes(fixturePassword));
  const accountPage = pilot.settings();
  assert.equal(accountPage.actionResult.status, 'unchanged');
  assert.ok(!accountPage.children.some(control => ['input', 'password'].includes(control.type)));
  assert.ok(accountPage.children.some(control => control.action === 'logout'));
  assert.ok(!accountPage.children.some(control => control.style === 'segments'));
  const switchPage = pilot.settings(accountPage.children.find(control => control.key === 'switch').action);
  assert.ok(switchPage.children.some(control => control.type === 'password'));
  assert.ok(switchPage.children.some(control => control.text === '已登录 · 测试昵称'));
  const existingSession = pilot.api.getSession();
  failedSwitch = true;
  const rejected = pilot.settings('login', { account: 'fixture-user', password: fixturePassword });
  assert.equal(rejected.actionResult.status, 'failed');
  assert.ok(rejected.children.some(control => control.type === 'password'));
  assert.equal(pilot.api.getSession(), existingSession);
  pilot.search('sample');
  assert.equal(pilot.calls.at(-1).params.UserId, 23);
  assert.equal(pilot.calls.at(-1).headers.Cookie, fixtureCookie);
  pilot.run('prepare', { trackId: fixtureTrack.SongNumber });
  assert.equal(pilot.calls.at(-1).params.UserId, 23);
  assert.match(JSON.stringify(setup().settings()), /游客/);
  const logoutPage = pilot.settings('logout');
  assert.equal(logoutPage.actionResult.status, 'updated');
  assert.ok(!logoutPage.dismiss);
  assert.deepEqual(logoutPage.menu, manifest.settingsMenu);
  assert.equal(pilot.api.getSession(), null);
  assert.deepEqual(pilot.run('getAccount', {}), { account: null });
  pilot.search('sample');
  assert.deepEqual({ Cookie: pilot.calls.at(-1).headers.Cookie, UserId: pilot.calls.at(-1).params.UserId }, guest);
});

test('failed account login returns a generic message without saving or echoing credentials', () => {
  const pilot = setup(() => ok({ Code: -1, Reason: fixturePassword }, [fixtureCookie]));
  const empty = pilot.settings('login');
  assert.equal(empty.actionResult.status, 'failed');
  assert.deepEqual(empty.menu, manifest.settingsMenu);
  assert.equal(pilot.calls.length, 0);
  const rejected = pilot.settings('login', { account: 'fixture-user', password: fixturePassword });
  assert.equal(rejected.actionResult.status, 'failed');
  assert.deepEqual(rejected.menu, manifest.settingsMenu);
  const rendered = JSON.stringify(rejected);
  assert.match(rendered, /登录失败/);
  assert.equal(pilot.api.getSession(), null);
  assert.ok(!rendered.includes(fixturePassword));
});

test('guest singers and ranks are mapped with independent package IDs and playable track pages', () => {
  const pilot = setup(call => {
    assert.deepEqual({ Cookie: call.headers.Cookie, UserId: call.params.UserId }, guest);
    if (call.command === 'GET_SONGS') {
      assert.deepEqual(call.params.Filter.Package, call.params.Filter.Package.Type === 1 ? { Type: 1, Id: '0024' } : { Type: 4, Id: '009' });
      return ok({ Count: 1, List: [fixtureTrack] });
    }
    if (call.params.PackageType === 1) {
      assert.deepEqual(call.params.Filter, { PYCode: '', Tag: '', Sex: '2', Region: '', Name: '歌手' });
      return ok({ Page: { RecordCount: '1' }, List: [{ SingerId: '0024', SingerName: '歌手', Mark: '港台女星', MidPicture: 'https://img.example.test/singer.jpg' }] });
    }
    assert.equal(call.params.PackageType, 4);
    return ok({ Count: 1, List: [{ RankId: '009', RankTitle: '热歌榜（2026第47期）', Picture: 'https://img.example.test/rank/R_HOT.jpg' }] });
  });
  const { singers } = pilot.run('singers', { query: '歌手', type: '女', offset: 0, limit: 10 });
  assert.deepEqual(singers[0], { singerId: '0024', name: '歌手', area: '港台', areaGroup: '中国', type: '女', image: 'https://img.example.test/singer.jpg' });
  const { charts } = pilot.run('charts', {});
  assert.deepEqual(charts[0], { chartId: '009', title: '热歌榜', visibilityId: 'R_HOT', hot: true, cover: 'https://img.example.test/rank/R_HOT.jpg' });
  assert.equal(pilot.run('singerSongs', { singerId: '0024', offset: 0, limit: 8 }).songs[0].trackId, fixtureTrack.SongNumber);
  assert.equal(pilot.run('chartSongs', { chartId: '009', offset: 0, limit: 8 }).songs[0].trackId, fixtureTrack.SongNumber);
});

test('iGeba makes a single HTTP request per operation on a transport failure', () => {
  const pilot = setup(call => {
    assert.equal(call.httpsOnly, false);
    assert.equal(call.followRedirects, false);
    const path = ['DO_LOGIN', 'GET_SONGADDR'].includes(call.command) ? 'telnet.php' : 'cloud.php';
    assert.equal(call.url, `http://app.ige8.net/${path}`);
    if (call.command === 'DO_LOGIN') return ok({ Code: 1, UserInfo: { UserId: 23 } }, [fixtureCookie]);
    throw new Error('connection unavailable');
  });
  const prepare = () => pilot.run('prepare', { trackId: fixtureTrack.SongNumber });
  assert.throws(() => pilot.run('charts', {}), /connection unavailable/);
  assert.equal(pilot.calls.length, 1);
  assert.equal(pilot.calls[0].timeoutMs, 1500);
  assert.throws(prepare, /connection unavailable/);
  assert.equal(pilot.calls.length, 2);
  pilot.settings('login', { account: 'fixture-user', password: fixturePassword });
  assert.throws(() => pilot.search('sample'), /connection unavailable/);
  assert.equal(pilot.calls.length, 4);
  assert.throws(prepare, /connection unavailable/);
  assert.equal(pilot.calls.length, 5);
});

test('only the public SDK is needed to sign the plugin and its local catalog', () => {
  const key = generateKeyPair();
  const entries = { 'manifest.json': JSON.stringify(manifest), 'index.js': bundleScript(script),
    [manifest.catalogAsset]: fs.readFileSync(path.join(__dirname, manifest.catalogAsset)) };
  const bundle = createPackage(entries, key.pem);
  const plugin = verifyPackage(bundle, key.fingerprint);
  assert.equal(plugin.manifest.id, 'org.wusing.igeba-pilot');
  assert.equal(plugin.manifest.buildCommit, 'local');
  assert.equal(plugin.manifest.versionCode, 1);
  assert.equal(plugin.manifest.minSdk, 11);
  assert.equal(plugin.manifest.maxSdk, 11);
  assert.equal(plugin.manifest.mediaStartIntervalSeconds, 60);
  assert.deepEqual([...plugin.entries.keys()].sort(), [manifest.catalogAsset, 'index.js', 'manifest.json']);
  const database = zlib.gunzipSync(plugin.entries.get(manifest.catalogAsset));
  assert.equal(database.subarray(0, 16).toString('ascii'), 'SQLite format 3\0');
  assert.ok(database.length <= 24 * 1024 * 1024);
  assert.ok(bundle.length <= 5 * 1024 * 1024);
  assert.ok(!bundle.includes(fixtureCookie) && !bundle.includes(fixturePassword));
  const oldSdk = { ...manifest, minSdk: 5, capabilities: manifest.capabilities.filter(cap => cap !== 'cursorPaging') };
  assert.throws(() => createPackage({ ...entries, 'manifest.json': JSON.stringify(oldSdk) }, key.pem), /catalog asset/);
  const { catalogAsset, ...withoutCatalog } = manifest;
  assert.throws(() => createPackage({ ...entries, 'manifest.json': JSON.stringify(withoutCatalog) }, key.pem), /too large/);
  delete entries[manifest.catalogAsset];
  assert.throws(() => createPackage(entries, key.pem), /catalog asset/);
});

test('fixed variants cannot be steered into the other directory mode', () => {
  const local = setup(undefined, undefined, 'local');
  local.api.queryCatalog = () => JSON.stringify({ songs: [], total: 0 });
  assert.equal(local.search('local only', { catalogMode: 'online' }).total, 0);
  assert.equal(local.calls.length, 0);
  const online = setup(() => ok({ List: [], Total: 0 }), undefined, 'online');
  online.api.queryCatalog = () => assert.fail('online package accessed a local catalog');
  online.search('online only', { catalogMode: 'local' });
  assert.ok(online.calls.length > 0);
});

test('publication requires a complete same-tag same-signer release set, not QA artifacts', () => {
  const key = generateKeyPair();
  const config = { ...require('@wusing-ktv/song-source-sdk/market.cjs').config(require('node:path').join(__dirname, '..')), fingerprint: key.fingerprint };
  const tag = 'v1.0.0';
  const version = releaseVersion(tag);
  const files = Object.entries(config.assets).map(([name, variant]) => {
    const bytes = buildVariant(key.pem, variant, version);
    const result = verifyPackage(bytes, key.fingerprint);
    assert.equal(result.manifest.minSdk, 11);
    assert.equal(result.entries.has(manifest.catalogAsset), variant !== 'online');
    if (variant === 'online') assert.ok(bytes.length < 128 * 1024);
    return { name, state: 'uploaded', size: bytes.length, bytes };
  });
  const read = asset => asset.bytes;
  assert.equal(verifyAssets(config, tag, files, read).length, 3);
  assert.throws(() => verifyAssets(config, tag, files.slice(1), read), /complete/);
  assert.throws(() => verifyAssets(config, 'v1.0.1', files, read), /version/);
  assert.throws(() => verifyAssets({ ...config, fingerprint: '0'.repeat(64) }, tag, files, read), /fingerprint/);
  const swapped = files.map(file => ({ ...file, name: file.name.replace(/local|combined/, text => text === 'local' ? 'combined' : 'local') }));
  assert.throws(() => verifyAssets(config, tag, swapped, read), /variant/);
  const qa = buildVariant(key.pem, 'online', { ...version, buildCommit: 'abcdef1' });
  assert.throws(() => verifyAssets(config, tag, files.map(file => file.name.includes('online') ? { ...file, bytes: qa, size: qa.length } : file), read), /channel/);
  assert.equal(latestPublished([{ tag_name: 'v2.0.0', draft: true }, { tag_name: 'v4.0.0', prerelease: true }, { tag_name: tag }]), tag);
  assert.throws(() => checkNext('v1.0.1', ''), /First release/);
  assert.throws(() => checkNext(tag, tag), /advance/);
  assert.doesNotThrow(() => checkNext('v1.1.0', tag));
});
