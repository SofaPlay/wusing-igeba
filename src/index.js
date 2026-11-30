'use strict';

var endpoint = 'https://app.ige8.net';
var trackPattern = /^\d{1,16}$/;
var confirmedVocalLayouts = { songs: {}, voiceChannels: {} };

function vocalLayout(trackId, channel) {
    var code = intValue(channel);
    var byCode = validInteger(code, 0, 255) ? confirmedVocalLayouts.voiceChannels[code] : null;
    var bySong = confirmedVocalLayouts.songs[trackId];
    var layout = { fallbackTracks: { original: 0, accompaniment: 1 } };
    [byCode, bySong].forEach(function (confirmed) {
        if (confirmed && confirmed.tracks) layout.tracks = confirmed.tracks;
        if (confirmed && confirmed.channels) layout.channels = confirmed.channels;
    });
    return layout;
}
var packagePattern = /^[a-z0-9_-]{1,64}$/i;
var cookiePair = /^[!#$%&'*+.^_`|~\dA-Za-z-]+=[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*$/;

function validInteger(value, min, max) {
    return typeof value === 'number' && value % 1 === 0 && value >= min && value <= max;
}

function intValue(value) {
    return typeof value === 'string' && /^-?\d{1,16}$/.test(value) ? Number(value) : value;
}

function expiredLogin(detail) {
    return typeof detail === 'string' && /\bsession (?:has )?expired\b|\bnot logged in\b|(?:会话|登录)(?:状态)?已?(?:失效|过期)|请重新登录/i.test(detail);
}

function cleanText(value, limit) {
    return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f-\x9f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, '').trim().slice(0, limit) : '';
}

function checkedUrl(value) {
    return typeof value === 'string' && value.length <= 2048 &&
        /^https?:\/\/[^/@?#\s]+(?:[/?][^#\s]*)?$/i.test(value) && !/[\\\x00-\x20]/.test(value) ? value : '';
}

function activeSession(api) {
    var raw = api.getSession();
    return raw ? JSON.parse(raw) : null;
}

function cookiesFor(headers) {
    var cookies = [];
    if (!Array.isArray(headers)) return cookies;
    headers.slice(0, 16).forEach(function (header) {
        if (typeof header !== 'string' || header.length > 1024) return;
        var parts = header.split(';');
        var pair = parts.shift().trim();
        if (!cookiePair.test(pair)) return;
        var cookie = { pair: pair, path: '/', expires: null };
        var maxAge = null;
        for (var index = 0; index < parts.length; ++index) {
            var field = parts[index].trim();
            var split = field.indexOf('=');
            if (split < 0) continue;
            var key = field.slice(0, split).toLowerCase();
            var value = field.slice(split + 1).trim();
            if (key === 'domain' && !/^\.?(?:app\.)?ige8\.net$/i.test(value)) return;
            if (key === 'path') cookie.path = value;
            if (key === 'max-age' && /^-?\d{1,10}$/.test(value)) maxAge = Number(value);
            if (key === 'expires') {
                var timestamp = Date.parse(value);
                if (!isNaN(timestamp)) cookie.expires = timestamp;
            }
        }
        if (maxAge !== null) cookie.expires = Date.now() + maxAge * 1000;
        if (['/', '/telnet.php', '/cloud.php'].indexOf(cookie.path) < 0) return;
        if (cookie.expires !== null && cookie.expires <= Date.now()) return;
        if (cookies.length < 4 && pair.length <= 512) cookies.push(cookie);
    });
    return cookies;
}

function post(api, session, command, params, address) {
    var path = address ? '/telnet.php' : '/cloud.php';
    var headers = { Accept: 'application/json' };
    if (session) {
        var cookie = session.cookies.filter(function (entry) {
            return (entry.path === '/' || entry.path === path) && (entry.expires === null || entry.expires > Date.now());
        }).map(function (entry) { return entry.pair; }).join('; ');
        if (cookie) headers.Cookie = cookie;
    }
    if (command !== 'DO_LOGIN') params.UserId = session ? session.userId : 0;
    var request = {
        url: endpoint + path, method: 'POST', bodyFormat: 'form', httpsOnly: true, followRedirects: false,
        headers: headers,
        body: 'VER=' + (address ? '10.0' : '6') + '&CMD=' + command + '&PARAMS=' + encodeURIComponent(JSON.stringify(params)).replace(/%20/g, '+')
    };
    var guestCatalog = !session && !address && (command === 'GET_SONGS' || command === 'GET_PACGS');
    if (guestCatalog) request.timeoutMs = 1500;
    if (address) request.reportTransientErrors = true;
    var response;
    try {
        response = api.request(JSON.stringify(request));
    } catch (error) {
        if (!guestCatalog) throw error;
        request.url = request.url.replace(/^https:/, 'http:');
        request.httpsOnly = false;
        response = api.request(JSON.stringify(request));
    }
    var result = JSON.parse(response);
    if (address && result.status === 0 && result.transientError === true) return { transientError: true };
    if (address && validInteger(result.status, 400, 599)) {
        if (result.status === 403 && expiredLogin(result.body)) throw new Error('i歌霸登录已失效，请重新登录');
        var failure = { httpError: result.status };
        if (typeof result.retryAfter === 'string' && result.retryAfter.length <= 128) failure.retryAfter = result.retryAfter;
        return failure;
    }
    if (result.status !== 200) throw new Error('i歌霸接口请求失败');
    var payload = JSON.parse(result.body);
    if (!payload || typeof payload !== 'object' || intValue(payload.Result) < 0) throw new Error('i歌霸服务拒绝请求');
    return { payload: payload, cookies: result.setCookie };
}

function track(row) {
    var number = row && row.SongNumber;
    var id = typeof number === 'string' || validInteger(number, 0, 9007199254740991) ? String(number) : '';
    var title = row && cleanText(row.SongName, 200);
    if (!trackPattern.test(id) || !title) throw new Error('i歌霸返回无效曲目');
    return { trackId: id, title: title, singer: cleanText(row.SingerName, 160),
        language: cleanText(row.LanguageName, 32), version: cleanText(row.Version, 100), vocalLayout: vocalLayout(id, row.VoiceChannel) };
}

function windowed(input, maxPageSize, load, map) {
    var offset = input.offset;
    var limit = input.limit;
    if (!validInteger(offset, 0, 2147483647) || !validInteger(limit, 0, 128)) throw new Error('无效分页参数');
    var size = limit > 0 && limit <= maxPageSize && offset % limit === 0 ? limit : maxPageSize;
    var page = Math.floor(offset / size);
    var total = null;
    var rows = [];
    do {
        var payload = load({ PageNo: page + 1, PageSize: size });
        if (!Array.isArray(payload.List)) throw new Error('i歌霸未返回列表');
        var count = intValue(payload.Page && payload.Page.RecordCount);
        if (!validInteger(count, 0, 1000000)) count = intValue(payload.Count);
        if (count == null) count = payload.List.length;
        if (!validInteger(count, 0, 1000000) || (total !== null && total !== count)) throw new Error('i歌霸返回无效分页');
        total = count;
        var start = page * size;
        var skip = Math.max(0, offset - start);
        rows = rows.concat(payload.List.slice(skip, skip + limit - rows.length).map(map));
        if (payload.List.length < Math.min(size, Math.max(0, total - start))) throw new Error('i歌霸返回不完整分页');
        page++;
    } while (rows.length < limit && offset + rows.length < total);
    return { rows: rows, total: total };
}

function songPage(input, api, filter) {
    var session = activeSession(api);
    var page = windowed(input, 50, function (page) {
        return post(api, session, 'GET_SONGS', { Filter: filter, Page: page }, false).payload;
    }, track);
    return { songs: page.rows, total: page.total };
}

function readCatalog(input, api, query) {
    if (query.collection !== 'charts') {
        query.offset = input.offset;
        query.limit = input.limit;
    }
    var page = JSON.parse(api.queryCatalog(JSON.stringify(query)));
    if (query.collection === 'songs') page.songs.forEach(function (song) { song.vocalLayout = vocalLayout(song.trackId); });
    return page;
}

var directoryVariant = 'combined';

function localDirectory(input) {
    return directoryVariant === 'local' || (directoryVariant === 'combined' && input.catalogMode === 'local');
}

function search(input, api) {
    var text = input.text.trim();
    if (localDirectory(input)) {
        var query = { collection: 'songs' };
        if (text) {
            if (input.exactTitle === true) query.titleEquals = text;
            else {
                query.text = text;
                query.fields = input.singerOnly ? ['singer'] : ['title', 'singer', 'initials', 'pinyin', 'id'];
                if (input.singerOnly || input.includeSingerPinyin) query.linkedSingerFields = ['name', 'initials', 'pinyin'];
                if (input.exactTitle === false) query.titleNotEquals = text;
            }
        }
        if (input.language && input.language !== '全部') query.language = input.language;
        return readCatalog(input, api, query);
    }
    if (!text) return { songs: [], total: 0 };
    var filter = {};
    filter[input.singerOnly ? 'Singer' : 'Name'] = text;
    return songPage(input, api, filter);
}

function singer(row) {
    var id = String(row.SingerId || '');
    var name = cleanText(row.SingerName, 160);
    if (!packagePattern.test(id) || !name) throw new Error('i歌霸返回无效歌手');
    var mark = cleanText(row.Mark, 48);
    var area = ['大陆', '港台', '日韩', '欧美'].filter(function (value) { return mark.indexOf(value) >= 0; })[0] || '其他';
    var group = area === '大陆' || area === '港台' ? '中国' : (area === '日韩' || area === '欧美' ? '外国' : '');
    var type = ['男', '女', '组合'].filter(function (value) { return mark.indexOf(value) >= 0; })[0] || '';
    return { singerId: id, name: name, area: area, areaGroup: group, type: type,
        image: checkedUrl(row.MidPicture) || checkedUrl(row.SmallPicture) || checkedUrl(row.LargePicture) };
}

function singers(input, api) {
    var query = (input.query || '').trim();
    if (localDirectory(input)) {
        var request = { collection: 'singers' };
        if (query) {
            request.text = query;
            request.fields = ['name', 'initials', 'pinyin'];
        }
        if (input.area === '中国') request.areas = ['大陆', '港台', '中国'];
        else if (input.area === '外国') request.areas = ['欧美', '日韩', '外国'];
        else if (input.area && input.area !== '全部') request.areas = [input.area];
        if (input.type && input.type !== '全部') request.type = input.type;
        return readCatalog(input, api, request);
    }
    var type = input.type === '男' ? '1' : input.type === '女' ? '2' : input.type === '组合' ? '3' : '';
    var filter = { PYCode: '', Tag: '', Sex: type, Region: '' };
    if (query) filter.Name = query;
    var session = activeSession(api);
    var page = windowed(input, 128, function (page) {
        return post(api, session, 'GET_PACGS', { PackageType: 1, Filter: filter, Page: page }, false).payload;
    }, singer);
    return { singers: page.rows, total: page.total };
}

function singerSongs(input, api) {
    var id = input.singerId;
    if (localDirectory(input)) {
        var query = { collection: 'songs' };
        if (id) query.singerId = id;
        else if (input.name) query.singerEquals = input.name;
        else return { songs: [], total: 0 };
        return readCatalog(input, api, query);
    }
    if (!id && input.name) {
        var candidates = singers({ query: input.name, offset: 0, limit: 24 }, api).singers;
        var match = candidates.filter(function (entry) { return entry.name.toLowerCase() === input.name.trim().toLowerCase(); })[0];
        if (!match) return { songs: [], total: 0 };
        id = match.singerId;
    }
    if (typeof id !== 'string' || !packagePattern.test(id)) throw new Error('无效歌手编号');
    return songPage(input, api, { Package: { Type: 1, Id: id } });
}

function charts(input, api) {
    if (localDirectory(input)) return readCatalog(input, api, { collection: 'charts' });
    var payload = post(api, activeSession(api), 'GET_PACGS', {
        PackageType: 4, Filter: '', Page: { PageNo: 1, PageSize: 64 }
    }, false).payload;
    if (!Array.isArray(payload.List) || payload.List.length > 64) throw new Error('i歌霸返回无效榜单');
    return { charts: payload.List.map(function (row) {
        var id = String(row.RankId || '');
        if (!packagePattern.test(id)) throw new Error('无效榜单编号');
        var cover = checkedUrl(row.Picture);
        var series = /\/rank\/(R_[A-Z0-9_]+)\.[a-z]+(?:[?#].*)?$/i.exec(cover);
        var visibility = series ? series[1].toUpperCase() : id;
        var original = cleanText(row.RankTitle, 160);
        var title = original.replace(/[（(](?:\d{4}-\d{2}-\d{2}|\d{4}第\d+期)[)）]$/, '').trim() || original;
        return { chartId: id, title: title, cover: cover, visibilityId: visibility,
            hot: visibility === 'R_HOT' || (!series && title === '热歌榜') };
    }) };
}

function chartSongs(input, api) {
    if (typeof input.chartId !== 'string' || !packagePattern.test(input.chartId)) throw new Error('无效榜单编号');
    if (localDirectory(input)) return readCatalog(input, api, { collection: 'songs', chartId: input.chartId });
    return songPage(input, api, { Package: { Type: 4, Id: input.chartId } });
}

function onMediaFailure(failure) {
    var retry = failure.kind === 'network' ? failure.transient === true :
        failure.kind === 'http' && !expiredLogin(failure.reason) && [403, 408, 429, 500, 502, 503, 504].indexOf(failure.status) >= 0;
    return retry ? { retry: true, cooldownSeconds: 60 } : { retry: false };
}

function prepare(input, api) {
    if (typeof input.trackId !== 'string' || !trackPattern.test(input.trackId)) throw new Error('无效的源内曲目 ID');
    var result = post(api, activeSession(api), 'GET_SONGADDR', { SongNumber: input.trackId }, true);
    if (result.httpError || result.transientError) return result;
    var payload = result.payload;
    var code = intValue(payload.Rights && payload.Rights.Code);
    if (code !== 0 && code !== 1) throw new Error('i歌霸未授予此曲播放权限');
    var url = checkedUrl(payload.FileUrl);
    if (!url) throw new Error('i歌霸未提供媒体地址');
    var channel = intValue(payload.VoiceChannel);
    return { url: url, range: 'bounded', voiceChannel: validInteger(channel, 0, 255) ? channel : 0,
        vocalLayout: vocalLayout(input.trackId, channel),
        expiresAtMillis: Date.now() + 120000 };
}

function settings(input, api) {
    var status = '';
    var dismiss = false;
    if (input.event === 'login') {
        var account = (input.values.account || '').trim();
        var password = input.values.password || '';
        if (!account || !password || account.length > 256 || password.length > 256) status = '请输入有效的账号和密码。';
        else {
            try {
                var result = post(api, null, 'DO_LOGIN', { UserName: account, Password: password,
                    ExeInfos: '{"WuSing":"igeba-pilot"}', EnvInfos: '{"Os":"Android"}', PlayerInfos: '{}', ReferId: 0 }, true);
                var user = result.payload.UserInfo;
                var id = intValue(user && user.UserId);
                if (!(intValue(result.payload.Code) > 0) || !validInteger(id, 1, 9007199254740991)) throw new Error('登录失败');
                api.setSession(JSON.stringify({ userId: id, nickname: cleanText(user.NickName, 100) || 'i歌霸用户', cookies: cookiesFor(result.cookies) }));
                status = '登录成功。';
                dismiss = true;
            } catch (error) {
                status = '登录失败，请核对账号、密码和网络。';
            }
        }
    } else if (input.event === 'logout') {
        api.setSession(null);
        status = '已退出，恢复游客访问。';
        dismiss = true;
    }
    var session = activeSession(api);
    var children = [
        { type: 'label', text: '登录仅在本次运行有效；不登录也可使用游客目录与可播曲目。' },
        { type: 'label', text: session ? '已登录：' + session.nickname : '游客 · 未登录' }
    ];
    if (session) children.push({ type: 'button', key: 'logout', text: '退出登录', action: 'logout' });
    else children.push({ type: 'input', key: 'account', text: 'i歌霸账号' },
        { type: 'password', key: 'password', text: '密码（不保存）' },
        { type: 'button', key: 'login', text: '登录', action: 'login' });
    if (status) children.push({ type: 'label', text: status });
    return { type: 'column', children: children, dismiss: dismiss,
        menu: session ? { title: '登录信息', value: '已登录：' + session.nickname } : { title: '登录', value: '未登录' } };
}
