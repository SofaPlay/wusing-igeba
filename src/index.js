'use strict';

var endpoint = 'http://app.ige8.net';
var trackPattern = /^\d{1,16}$/;
var confirmedVocalLayouts = { songs: {}, voiceChannels: {} };
var onlineCursorPaging = true;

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
        url: endpoint + path, method: 'POST', bodyFormat: 'form', httpsOnly: false, followRedirects: false,
        headers: headers,
        body: 'VER=' + (address ? '10.0' : '6') + '&CMD=' + command + '&PARAMS=' + encodeURIComponent(JSON.stringify(params)).replace(/%20/g, '+')
    };
    var guestCatalog = !session && !address && (command === 'GET_SONGS' || command === 'GET_PACGS');
    if (guestCatalog) request.timeoutMs = 1500;
    if (address) request.reportTransientErrors = true;
    var result = JSON.parse(api.request(JSON.stringify(request)));
    if (address && result.status === 0 && result.transientError === true) return { transientError: true };
    if (address && validInteger(result.status, 400, 599)) {
        if (result.status === 403 && expiredLogin(result.body)) return loginFailure(session);
        var failure = { httpError: result.status };
        if (typeof result.retryAfter === 'string' && result.retryAfter.length <= 128) failure.retryAfter = result.retryAfter;
        return failure;
    }
    if (result.status !== 200) throw new Error('i歌霸接口请求失败');
    var payload = JSON.parse(result.body);
    if (!payload || typeof payload !== 'object' || intValue(payload.Result) < 0) throw new Error('i歌霸服务拒绝请求');
    return { payload: payload, cookies: result.setCookie };
}

function track(row, chartSlot) {
    var number = row && row.SongNumber;
    var id = typeof number === 'string' || validInteger(number, 0, 9007199254740991) ? String(number) : '';
    var title = row && cleanText(row.SongName, 200);
    if (!trackPattern.test(id) || !title) {
        if (!chartSlot) throw new Error('i歌霸返回无效曲目');
        if (!trackPattern.test(id)) return { trackId: chartSlot, id: null, title: title || '曲目资料缺失',
            singer: cleanText(row && row.SingerName, 160), playability: 'unavailable' };
    }
    return { trackId: id, title: title || '曲号 ' + id, singer: cleanText(row.SingerName, 160),
        language: cleanText(row.LanguageName, 32), version: cleanText(row.Version, 100), vocalLayout: vocalLayout(id, row.VoiceChannel) };
}

function windowed(input, maxPageSize, load, map, ranked) {
    var offset = input.offset == null ? 0 : input.offset;
    var limit = input.limit;
    if (!validInteger(offset, 0, 2147483647) || !validInteger(limit, 0, 128)) throw new Error('无效分页参数');
    var cursorMode = Object.prototype.hasOwnProperty.call(input, 'cursor');
    var cursor = input.cursor == null ? '1:0' : input.cursor;
    var cursorPattern = ranked ? /^\d{1,6}:\d{1,3}(?::\d{1,7})?$/ : /^\d{1,6}:\d{1,3}$/;
    if (cursorMode && (typeof cursor !== 'string' || !cursorPattern.test(cursor) || !limit)) throw new Error('无效分页游标');
    var parts = cursorMode ? cursor.split(':') : [1, 0];
    var page = Number(parts[0]);
    var skip = Number(parts[1]);
    var before = parts[2] == null ? (page - 1) * maxPageSize : Number(parts[2]);
    if (!page || skip >= maxPageSize || before > 1000000) throw new Error('无效分页游标');
    function nextCursor(number, position, preceding) {
        return number + ':' + position + (ranked ? ':' + preceding : '');
    }
    function mapped(wire, index) {
        var row = map(wire, before + index + 1);
        if (ranked) row.rank = before + index + 1;
        return row;
    }
    var rows = [];
    var hasMore;
    var seen = Object.create(null);
    do {
        var payload = load({ PageNo: page, PageSize: maxPageSize });
        if (!Array.isArray(payload.List) || payload.List.length > maxPageSize) throw new Error('i歌霸未返回有效列表');
        var count = intValue(payload.Page && payload.Page.RecordCount);
        if (!validInteger(count, 0, 1000000)) count = intValue(payload.Count);
        var maxPages = Math.ceil(1000000 / maxPageSize);
        var pageCount = intValue(payload.Page && payload.Page.PageCount);
        if (!validInteger(pageCount, 0, maxPages)) pageCount = validInteger(count, 0, 1000000) ? Math.ceil(count / maxPageSize) : null;
        hasMore = pageCount === null ? payload.List.length === maxPageSize : page < pageCount;
        if (cursorMode) {
            var end = skip + limit;
            rows = payload.List.slice(skip, end).map(function (wire, index) { return mapped(wire, skip + index); });
            if (end < payload.List.length) return { rows: rows, hasMore: true, nextCursor: nextCursor(page, end, before) };
            return { rows: rows, hasMore: hasMore, nextCursor: hasMore ? nextCursor(page + 1, 0, before + payload.List.length) : null };
        }
        payload.List.map(mapped).forEach(function (row) {
            var id = row.trackId || row.singerId;
            if (ranked || !seen[id]) rows.push(row);
            if (!ranked) seen[id] = true;
        });
        before += payload.List.length;
        page++;
        if (page > maxPages && hasMore) throw new Error('i歌霸返回无效分页');
    } while (hasMore);
    return { rows: rows.slice(offset, offset + limit), total: rows.length };
}

function directoryPage(key, page) {
    var result = {};
    result[key] = page.rows;
    if (page.total != null) result.total = page.total;
    else { result.hasMore = page.hasMore; result.nextCursor = page.nextCursor; }
    return result;
}

function songPage(input, api, filter, ranked) {
    var session = activeSession(api);
    var page = windowed(input, 50, function (page) {
        return post(api, session, 'GET_SONGS', { Filter: filter, Page: page }, false).payload;
    }, function (wire, rank) {
        return track(wire, ranked ? 'chart-slot:' + filter.Package.Id + ':' + rank : null);
    }, ranked);
    return directoryPage('songs', page);
}

function readCatalog(input, api, query) {
    if (query.collection !== 'charts') {
        query.offset = input.offset == null ? Number(input.cursor || 0) : input.offset;
        query.limit = input.limit;
    }
    var page = JSON.parse(api.queryCatalog(JSON.stringify(query)));
    if (query.collection === 'songs') page.songs.forEach(function (song, index) {
        song.vocalLayout = vocalLayout(song.trackId);
        if (query.chartId) song.rank = query.offset + index + 1;
    });
    if (Object.prototype.hasOwnProperty.call(input, 'cursor') && query.collection !== 'charts') {
        var next = query.offset + page[query.collection].length;
        page.hasMore = next < page.total;
        page.nextCursor = page.hasMore ? String(next) : null;
    }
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
    if (!text) return Object.prototype.hasOwnProperty.call(input, 'cursor') ? { songs: [], total: 0, hasMore: false, nextCursor: null } : { songs: [], total: 0 };
    var filter = {};
    filter[input.singerOnly ? 'Singer' : 'Name'] = text;
    var page = songPage(input, api, filter);
    if (Object.prototype.hasOwnProperty.call(input, 'cursor')) page.songs = page.songs.filter(function (row) {
        if (input.language && input.language !== '全部' && input.language !== row.language) return false;
        return input.singerOnly || input.exactTitle == null || (row.title.toLowerCase() === text.toLowerCase()) === input.exactTitle;
    });
    return page;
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
    function load(page) {
        return post(api, session, 'GET_PACGS', { PackageType: 1, Filter: filter, Page: page }, false).payload;
    }
    if (!query && !Object.prototype.hasOwnProperty.call(input, 'cursor') && input.limit && input.offset % input.limit === 0) {
        var first = load({ PageNo: input.offset / input.limit + 1, PageSize: input.limit });
        var count = intValue(first.Page && first.Page.RecordCount);
        if (!validInteger(count, 0, 1000000)) count = intValue(first.Count);
        if (!validInteger(count, 0, 1000000)) count = first.List.length;
        if (Array.isArray(first.List) && first.List.length === Math.min(input.limit, Math.max(0, count - input.offset))) {
            return { singers: first.List.map(singer), total: count };
        }
    }
    var page = windowed(input, 128, load, singer);
    return directoryPage('singers', page);
}

function singerSongs(input, api) {
    var id = input.singerId;
    if (!id) {
        var name = (input.name || '').trim().toLowerCase();
        var choices = [];
        var offset = 0;
        if (!name) return { songs: [], total: 0 };
        do {
            var batch = singers({ query: input.name, offset: offset, limit: 128, catalogMode: input.catalogMode }, api);
            choices = choices.concat(batch.singers.filter(function (entry) {
                return entry.name.trim().toLowerCase() === name;
            }));
            offset += batch.singers.length;
            if (!batch.singers.length && offset < batch.total) throw new Error('i歌霸歌手分页无效');
        } while (offset < batch.total);
        if (choices.length !== 1) {
            var result = { songs: [], total: 0 };
            if (choices.length) result.singerChoices = choices;
            if (Object.prototype.hasOwnProperty.call(input, 'cursor')) { result.hasMore = false; result.nextCursor = null; }
            return result;
        }
        id = choices[0].singerId;
    }
    if (localDirectory(input)) {
        return readCatalog(input, api, { collection: 'songs', singerId: id });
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
    return songPage(input, api, { Package: { Type: 4, Id: input.chartId } }, true);
}

function onMediaFailure(failure) {
    var retry = failure.kind === 'network' ? failure.transient === true :
        failure.kind === 'http' && !expiredLogin(failure.reason) && [403, 408, 429, 500, 502, 503, 504].indexOf(failure.status) >= 0;
    return retry ? { retry: true, cooldownSeconds: 60 } : { retry: false };
}

function loginFailure(session) {
    return { httpError: 401, userMessage: session ? 'i歌霸登录已失效，请重新登录后点歌' : 'i歌霸返回「未登录」，未提供播放地址。可前往「设置 → 歌源 → i歌霸 → i歌霸账号」登录后重试。' };
}

function prepare(input, api) {
    if (typeof input.trackId === 'string' && input.trackId.indexOf('chart-slot:') === 0) return { httpError: 404 };
    if (typeof input.trackId !== 'string' || !trackPattern.test(input.trackId)) throw new Error('无效的源内曲目 ID');
    var session = activeSession(api);
    var result = post(api, session, 'GET_SONGADDR', { SongNumber: input.trackId }, true);
    if (result.httpError || result.transientError) return result;
    var payload = result.payload;
    var code = intValue(payload.Rights && payload.Rights.Code);
    var url = checkedUrl(payload.FileUrl);
    var allowed = code === 0 || code === 1;
    var reason = payload.Rights && payload.Rights.Reason;
    if ((!allowed || !url) && (reason === '未登录' || expiredLogin(reason))) return loginFailure(session);
    if (!allowed) throw new Error('i歌霸未授予此曲播放权限');
    if (!url) throw new Error('i歌霸未提供媒体地址');
    var channel = intValue(payload.VoiceChannel);
    return { url: url, range: 'bounded', voiceChannel: validInteger(channel, 0, 255) ? channel : 0,
        vocalLayout: vocalLayout(input.trackId, channel) };
}

function getAccount(input, api) {
    var session = activeSession(api);
    return { account: session ? { name: session.nickname } : null };
}

function settings(input, api) {
    var status = '';
    var outcome = 'unchanged';
    if (input.event === 'login') {
        outcome = 'failed';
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
                outcome = 'updated';
            } catch (error) {
                status = '登录失败，请核对账号、密码和网络。';
            }
        }
    } else if (input.event === 'logout') {
        api.setSession(null);
        status = '已退出，恢复游客访问。';
        outcome = 'updated';
    }
    var session = activeSession(api);
    var showForm = !session || input.event === 'switch' || outcome === 'failed';
    var children = [
        { type: 'label', text: session ? '已登录 · ' + session.nickname : '游客 · 未登录' }
    ];
    if (showForm) children.push({ type: 'input', key: 'account', text: 'i歌霸账号' },
        { type: 'password', key: 'password', text: '密码（不保存）' },
        { type: 'button', key: 'login', text: '登录', action: 'login' });
    else children.push({ type: 'button', key: 'switch', text: '账号密码换号', action: 'switch' },
        { type: 'button', key: 'logout', text: '退出登录', action: 'logout' });
    if (status) children.push({ type: 'label', text: status });
    children.push({ type: 'label', text: '登录在本次运行期间有效。' });
    return { type: 'column', children: children, actionResult: { status: outcome },
        menu: { title: 'i歌霸账号', value: session ? '已登录 · ' + session.nickname : '未登录' } };
}
