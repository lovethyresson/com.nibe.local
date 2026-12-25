/* Shared pairing/Repair navigation. Sections stay mounted so Back preserves drafts. */
/* global Homey */
/* eslint-disable no-unused-vars */
// Pair and Repair share the same disclosure. Leave the checkbox and its label
// independent so viewing the available features never changes a selection.
function nibeDisclosure(name, id, details, onOpen) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'expand';
    button.setAttribute('aria-label', name);
    button.setAttribute('aria-controls', id);
    button.setAttribute('aria-expanded', 'false');
    details.id = id;
    details.hidden = true;
    button.onclick = function () {
        details.hidden = !details.hidden;
        button.setAttribute('aria-expanded', String(!details.hidden));
        if (!details.hidden && onOpen) onOpen();
    };
    return button;
}

// Inline masks follow the Homey theme. test/icons.test.ts checks them against both drivers.
function nibeIcon(role) {
    var artwork = {
        "main": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M10 8V4a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 22 4v16a1.5 1.5 0 0 1-1.5 1.5H16M14 6.5h4\"/><rect x=\"1.7\" y=\"10.9\" width=\"11.6\" height=\"10.6\" rx=\"1.5\"/><circle cx=\"7.5\" cy=\"16.2\" r=\"2.5\" stroke-width=\"1.65\"/></svg>",
        "heating": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9.3 13.3V5a2.7 2.7 0 0 1 5.4 0v8.3a4.8 4.8 0 1 1-5.4 0Z\"/><path d=\"M12 9.8v7.5\" stroke-width=\"2\"/><circle cx=\"12\" cy=\"17.3\" r=\"2.45\" stroke=\"none\" fill=\"currentColor\"/></svg>",
        "hotwater": "<svg viewBox=\"0 0 100 100\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M50 10 C66 38 71 50 71 57 A21 21 0 0 1 29 57 C29 50 34 38 50 10 Z\" fill=\"currentColor\"/><path d=\"M22 86 c9-8 19-8 28 0 s19 8 28 0\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"5\" stroke-linecap=\"round\"/></svg>",
        "pool": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6.5 14V5a2.5 2.5 0 0 1 5 0M14 14V5a2.5 2.5 0 0 1 5 0M6.5 8H14m-7.5 3.8H14M2 16q2.5-2 5 0t5 0 5 0 5 0M2 20.5q2.5-2 5 0t5 0 5 0 5 0\"/></svg>",
        "cooling": "<svg viewBox=\"0 0 100 100\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M28 34 a8 8 0 0 1 16 0 v30 a14 14 0 1 1 -16 0 Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"5\" stroke-linejoin=\"round\"/><circle cx=\"36\" cy=\"76\" r=\"9.5\" fill=\"currentColor\"/><rect x=\"32\" y=\"62\" width=\"8\" height=\"14\" fill=\"currentColor\"/><g stroke=\"currentColor\" stroke-width=\"4.5\" stroke-linecap=\"round\"><line x1=\"72\" y1=\"18\" x2=\"72\" y2=\"50\"/><line x1=\"58\" y1=\"26\" x2=\"86\" y2=\"42\"/><line x1=\"86\" y1=\"26\" x2=\"58\" y2=\"42\"/></g></svg>",
        "solar": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"4.65\"/><path d=\"M12 2v2.55M12 19.45V22M2 12h2.55M19.45 12H22M4.93 4.93l1.8 1.8M17.27 17.27l1.8 1.8M4.93 19.07l1.8-1.8M17.27 6.73l1.8-1.8\"/></svg>"
    };
    var span = document.createElement('span');
    span.className = 'role-icon';
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = Object.prototype.hasOwnProperty.call(artwork, role) ? artwork[role] : '';
    return span;
}

function NibeSetup(options) {
    var api = this;
    var t = function (key) { return Homey.__('pair.setup.' + key); };
    var originalTitle = Homey.__(options.mode === 'pair' ? 'pair.devices.title' : 'pair.features.title');
    var originalIntro = options.intro || Homey.__(options.mode === 'pair' ? 'pair.devices.intro' : 'pair.features.intro');
    var view = document.getElementById(options.mode === 'pair' ? 'nibe-pair-setup' : 'nibe-repair-setup');
    var form = view.querySelector('form');
    var navigation = el('nav', undefined, 'setup-navigation'); navigation.hidden = true;
    view.querySelector('.pair-hero').before(navigation);
    var shell = document.createElement('div');
    shell.className = 'setup-shell';
    shell.hidden = true;
    form.appendChild(shell);
    var parking = document.createElement('div'); parking.hidden = true; form.appendChild(parking);
    var sections = [];
    var ready = {};
    var config = options.indoorSensors || null;
    var useHomey = !!config;
    var selected = (config && config.sensors || []).slice();
    var inventory = [];
    var validated = false;
    var reviewedTemperature;
    function degrees(value) {
        return typeof value === 'number' ? value.toLocaleString() + ' °C' : '—';
    }
    var heating;
    var active = config && config.state === 'active';
    var activeMessage = 'active_note';
    var error;
    var generation = 0;
    var discardPending = false;
    var pickerState = {query: '', room: '', type: '', page: 0, all: false};
    form.onsubmit = function (e) { e.preventDefault(); };
    function el(tag, text, cls) {
        var node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    }
    function button(text, fn, primary) {
        var b = el('button', text, primary ? 'homey-button-primary-full' : 'homey-button-secondary');
        b.type = 'button'; b.onclick = fn; return b;
    }
    function heading(title, intro) {
        // Homey's translation pass can run again after navigation. These are now dynamic.
        view.querySelector('.pair-hero-title').removeAttribute('data-i18n');
        view.querySelector('.pair-hero-sub').removeAttribute('data-i18n');
        Homey.setTitle(title);
        var target = view.querySelector('.pair-hero');
        target.tabIndex = -1;
        target.setAttribute('role', 'heading');
        target.setAttribute('aria-level', '1');
        target.setAttribute('aria-label', title);
        target.focus({preventScroll: true});
        view.scrollIntoView?.({block: 'start'});
        view.querySelector('.pair-hero-title').textContent = title;
        view.querySelector('.pair-hero-sub').textContent = intro || '';
    }
    function clear(title, intro) {
        generation++;
        navigation.inert = shell.inert = false;
        sections.forEach(function (s) { if (s.sources) parking.appendChild(s.sources); if (s.zones) parking.appendChild(s.zones); if (s.content) parking.appendChild(s.content); });
        if (options.consent) parking.appendChild(options.consent);
        navigation.replaceChildren(); navigation.hidden = false;
        shell.replaceChildren();
        shell.hidden = false;
        Array.from(form.children).forEach(function (n) { if (n !== shell) n.hidden = true; });
        view.querySelector('.pair-hero').classList.remove('setup-source-hero');
        view.querySelector('.pair-hero').classList.add('setup-hero');
        heading(title, intro);
        error = el('p', '', 'setup-error'); error.setAttribute('role', 'alert'); shell.appendChild(error);
    }
    function fail(err) { error.textContent = err && err.message || String(err); }
    function emit(event, data) {
        return new Promise(function (resolve, reject) {
            var timeout = setTimeout(function () { reject(new Error(t('request_timeout'))); }, event === 'activate_indoor' ? 45000 : 20000);
            Homey.emit(event, data || {}, function (err, result) {
                clearTimeout(timeout); if (err) reject(err); else resolve(result);
            });
        });
    }
    function busy(b, job) {
        b.disabled = true;
        var caption = b.textContent; var message = error;
        var old = generation;
        navigation.inert = shell.inert = true;
        b.textContent = t('checking'); message.textContent = '';
        return job().catch(function (err) {
            message.textContent = err && err.message || String(err);
            if (b.isConnected) { b.before(message); message.scrollIntoView?.({block: 'nearest'}); }
        }).finally(function () {
            if (generation === old) navigation.inert = shell.inert = false;
            b.disabled = false; b.textContent = b.dataset.caption || caption;
        });
    }
    function back(fn) {
        var b = button(t('back'), fn); b.classList.add('setup-back'); navigation.appendChild(b);
    }
    function draft() { return {sensors: selected.slice(), state: 'pending'}; }
    function key(s) { return s.deviceId + ':' + s.capabilityId; }
    function nativeMode() {
        if (active) { handover(); return; }
        useHomey = false; validated = false;
        discardPending = config?.state === 'pending' && options.mode === 'repair';
        temperature();
    }
    function temperature() {
        clear(t('heating'), [zoneLabel(), t('source_intro')].filter(Boolean).join(' · '));
        view.querySelector('.pair-hero-title').textContent = t('source_title');
        view.querySelector('.pair-hero-title').hidden = false;
        view.querySelector('.pair-hero').classList.add('setup-source-hero');
        var nativeCard = el('div', undefined, 'setup-source-card' + (!useHomey ? ' is-selected' : ''));
        var native = el('label', undefined, 'setup-source-label');
        var n = document.createElement('input'); n.type = 'radio'; n.name = 'temperature-mode'; n.checked = !useHomey;
        n.onchange = nativeMode;
        native.append(n, el('span', t('nibe'), 'setup-source-title'));
        nativeCard.appendChild(native);
        heating.sources.hidden = useHomey;
        heating.sources.classList.add('setup-native-detail');
        shell.appendChild(nativeCard);

        var homeyCard = el('div', undefined, 'setup-source-card' + (useHomey ? ' is-selected' : ''));
        var label = el('label', undefined, 'setup-source-label');
        var h = document.createElement('input'); h.type = 'radio'; h.name = 'temperature-mode'; h.checked = useHomey;
        h.onchange = function () { useHomey = true; discardPending = false; temperature(); };
        var text = el('span', undefined, 'setup-source-copy');
        text.append(el('span', t('homey'), 'setup-source-title'),
            el('span', t('source_homey_desc'), 'setup-source-description'));
        label.append(h, text); homeyCard.appendChild(label); shell.appendChild(homeyCard);
        nativeCard.appendChild(heating.sources);
        var notice = el('p', t(activeMessage), 'setup-notice');
        if (active) shell.appendChild(notice);
        if (discardPending) shell.appendChild(el('p', t('discard_pending'), 'setup-notice warning'));
        if (useHomey && !active && options.mode === 'pair') shell.appendChild(el('p', t('pending_hint'), 'setup-notice'));
        if (options.mode === 'repair' && config) {
            var statusBox = el('div', undefined, 'register-desc'); shell.appendChild(statusBox);
            emit('indoor_status').then(function (status) {
                if (active && status.state) {
                    activeMessage = status.state === 'active' ? 'active_note' : 'retry_feed';
                    notice.textContent = t(activeMessage);
                }
                statusBox.textContent = 'BT50: ' + (status.measured == null ? '—' : degrees(status.measured));
                // Register 116 describes climate system 1, independent of the thermostat zone.
                if (status.zone != null)
                    statusBox.appendChild(el('div', t('system_one_average') + ': ' + degrees(status.zone)));
                if (status.message) statusBox.appendChild(el('p', status.message));
            }).catch(function (err) { statusBox.textContent = err.message || String(err); });
        }
        if (config?.state === 'pending' && useHomey && options.mode === 'repair') {
            shell.appendChild(el('p', t('pending_note'), 'setup-notice'));
            shell.appendChild(button(t('keep_pending'), function () {
                selected = config.sensors.slice();
                validated = true;
                finish(heating);
            }));
        }
        if (active && config) {
            var keep = button(t('keep_active'), function () {
                selected = config.sensors.slice(); validated = true;
                finish(heating);
            });
            shell.appendChild(keep);
        }
        var next = button(useHomey ? t('choose_sensors') : t('save_section'), function () {
            if (useHomey) picker(); else finish(heating);
        }, true);
        shell.appendChild(next); back(heating.zones ? zones : returnToTasks);
    }
    // Which zone the thermostat sets: its own step, before the temperature source, and only on a
    // pump with two or more zones. Continue stays disabled until a zone is picked.
    function zones() {
        clear(t('heating'), t('thermostat_zone_intro'));
        view.querySelector('.pair-hero-title').textContent = t('thermostat_zone_title');
        view.querySelector('.pair-hero-title').hidden = false;
        view.querySelector('.pair-hero').classList.add('setup-source-hero');
        shell.appendChild(heating.zones);
        var next = button(t('next'), temperature, true);
        var update = function () { next.disabled = !heating.zones.querySelector('input:checked'); };
        heating.zones.onchange = update; update();
        shell.appendChild(next); back(returnToTasks);
    }
    function zoneLabel() {
        var picked = heating && heating.zones && heating.zones.querySelector('input:checked');
        return picked ? picked.dataset.label : null;
    }
    function picker() {
        clear(t('heating'), t('picker_intro'));
        var search = document.createElement('input'); search.type = 'search'; search.placeholder = t('search');
        search.setAttribute('aria-label', t('search')); search.className = 'setup-search';
        var filters = el('div', undefined, 'setup-filters');
        var room = document.createElement('select'); room.setAttribute('aria-label', t('room'));
        var type = document.createElement('select'); type.setAttribute('aria-label', t('type'));
        filters.append(room, type); filters.hidden = true;
        var picked = el('div', undefined, 'setup-picked'); picked.setAttribute('aria-live', 'polite');
        var results = el('div'); results.setAttribute('aria-live', 'polite');
        var showAll = pickerState.all; var page = pickerState.page; var onlySelected = false;
        search.value = pickerState.query;
        var count = el('p', '', 'register-desc');
        var next = button(t('review_sensors'), function () { busy(next, async function () {
            var result = await emit('validate_indoor_sensors', draft());
            validated = true; reviewSensors(result.value);
        }); }, true);
        next.classList.add('picker-review');
        shell.append(search, filters, picked, count, results);
        back(temperature);
        function normalized(text) { return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
        function fill(select, title, values) {
            select.replaceChildren(new Option(title, ''));
            values.forEach(function (v) { select.appendChild(new Option(v, v)); });
        }
        function draw() {
            var browsing = !!search.value.trim() || showAll || onlySelected;
            filters.hidden = !browsing;
            var focused = document.activeElement;
            var focusKey = focused && focused.dataset.sensor;
            picked.replaceChildren(); results.replaceChildren(); next.disabled = selected.length === 0 || selected.length > 30;
            count.textContent = t('selected_sensors') + ' · ' + selected.length + ' / 30';
            pickerState = {query: search.value, room: room.value, type: type.value, page: page, all: showAll};
            selected.forEach(function (ref) {
                var s = inventory.find(function (r) { return key(r) === key(ref); });
                var roomName = s && s.room.split(' / ').slice(-1)[0];
                var chip = button((s ? s.name + ' · ' + roomName : t('missing')) + ' ×', function () {
                    selected = selected.filter(function (r) { return key(r) !== key(ref); }); validated = false; draw();
                });
                chip.classList.add('setup-chip'); picked.appendChild(chip);
            });
            if (selected.length) {
                var showSelected = button(onlySelected ? t('all_matches') : t('selected_only'), function () {
                    onlySelected = !onlySelected; page = 0; draw();
                });
                showSelected.classList.add('setup-small-action'); picked.appendChild(showSelected);
            }
            if (!browsing) { results.appendChild(button(t('show_all'), function () { showAll = true; draw(); })); return; }
            var query = normalized(search.value.trim());
            var matches = inventory.filter(function (s) {
                if (onlySelected) return selected.some(function (r) { return key(r) === key(s); });
                return (!query || normalized([s.name, s.room, s.type, s.app, s.capabilityId].join(' ')).includes(query))
                    && (!room.value || s.room === room.value || s.room.startsWith(room.value + ' / '))
                    && (!type.value || s.type === type.value);
            });
            if (page * 8 >= matches.length) page = 0;
            results.appendChild(el('p', matches.length + ' ' + t('matches')));
            var lastRoom;
            matches.slice(page * 8, page * 8 + 8).forEach(function (s) {
                if (lastRoom !== s.room) { results.appendChild(el('h3', s.room || t('no_room'))); lastRoom = s.room; }
                var row = el('label', undefined, 'setup-sensor');
                var input = document.createElement('input'); input.type = 'checkbox';
                input.checked = selected.some(function (r) { return key(r) === key(s); });
                var valid = s.available && s.value !== null && s.value >= 5 && s.value <= 40;
                input.dataset.sensor = key(s);
                input.disabled = (!valid || selected.length >= 30) && !input.checked;
                input.onchange = function () {
                    selected = selected.filter(function (r) { return key(r) !== key(s); });
                    if (input.checked) selected.push({deviceId: s.deviceId, capabilityId: s.capabilityId});
                    validated = false; draw();
                };
                var info = el('span', s.name);
                info.appendChild(el('small', [s.type, s.app].join(' · ')));
                info.appendChild(el('small', s.updatedAt ? t('changed_at') + ' · ' + new Date(s.updatedAt).toLocaleString() : t('unknown_age')));
                var reading = valid ? degrees(s.value)
                    : t(s.available && s.value !== null ? 'outside_range' : 'unavailable');
                row.append(input, info, el('span', reading)); results.appendChild(row);
            });
            if (focusKey) {
                var replacement = Array.from(results.querySelectorAll('input')).find(function (node) {
                    return node.dataset.sensor === focusKey;
                });
                (replacement || search).focus({preventScroll: true});
            }
            if (matches.length > 8) {
                var pager = el('div', undefined, 'setup-actions');
                var prev = button(t('previous_page'), function () { page--; draw(); }); prev.disabled = page === 0;
                var more = button(t('next'), function () { page++; draw(); }); more.disabled = (page + 1) * 8 >= matches.length;
                pager.append(prev, el('span', (page + 1) + ' / ' + Math.ceil(matches.length / 8)), more); results.appendChild(pager);
            }
        }
        search.oninput = function () { page = 0; draw(); }; room.onchange = type.onchange = function () { page = 0; draw(); };
        var refresh = button(t('refresh'), function () { busy(refresh, load); });
        refresh.classList.add('setup-small-action'); shell.append(refresh, next);
        async function load() {
            inventory = await emit('get_indoor_sensors');
            fill(room, t('all_rooms'), Array.from(new Set(inventory.map(function (s) { return s.room; }))));
            fill(type, t('all_types'), Array.from(new Set(inventory.map(function (s) { return s.type; }))).sort());
            room.value = pickerState.room || ''; type.value = pickerState.type || '';
            draw();
        }
        next.disabled = true;
        refresh.disabled = true;
        load().catch(fail).finally(function () { refresh.disabled = false; });
    }
    function reviewSensors(value) {
        reviewedTemperature = value;
        clear(t('heating'), '');
        var group = el('section', undefined, 'setup-task-group setup-sensor-review');
        group.appendChild(el('h3', t('selected_sensors')));
        var list = el('ul', undefined, 'setup-review-list');
        inventory.filter(function (sensor) {
            return selected.some(function (ref) { return key(sensor) === key(ref); });
        }).forEach(function (sensor) {
            var row = el('li', undefined, 'setup-review-row');
            var copy = el('div', undefined, 'setup-review-copy');
            copy.append(el('strong', sensor.name), el('span', sensor.room));
            row.append(copy, el('span', degrees(sensor.value), 'setup-review-value'));
            list.appendChild(row);
        });
        group.appendChild(list); shell.appendChild(group);
        var summary = el('section', undefined, 'setup-temperature-summary');
        summary.append(el('h3', selected.length > 1 ? t('average') : t('temperature')),
            el('strong', degrees(value)));
        if (selected.length > 1) summary.appendChild(el('p', t('review_intro')));
        shell.appendChild(summary);
        if (options.mode === 'pair') {
            shell.appendChild(el('p', t('pending_hint')));
            shell.appendChild(button(t('use_sensors'), function () { finish(heating); }, true));
        } else shell.appendChild(button(t('setup_pump'), prepare, true));
        back(picker);
    }
    function prepare() {
        clear(t('heating'), t('setup_pump'));
        view.querySelector('.pair-hero-title').textContent = t('setup_pump');
        view.querySelector('.pair-hero-sub').textContent = [zoneLabel(), degrees(reviewedTemperature), t('pump_intro')].filter(Boolean).join(' · ');
        view.querySelector('.pair-hero').classList.add('setup-source-hero');
        var pumpGroup = el('section', undefined, 'setup-task-group');
        pumpGroup.appendChild(el('h3', t('on_pump')));
        var steps = el('ol', undefined, 'setup-pump-steps');
        [['enable_title', 'enable_detail'], ['zone_title', 'zone_detail'], ['control_title', 'control_detail']].forEach(function (keys) {
            var step = el('li');
            var copy = el('div'); copy.append(el('strong', t(keys[0])), el('p', t(keys[1])));
            step.appendChild(copy); steps.appendChild(step);
        });
        pumpGroup.appendChild(steps); shell.appendChild(pumpGroup);
        var homeyGroup = el('section', undefined, 'setup-task-group setup-confirm-group');
        homeyGroup.appendChild(el('h3', t('in_homey')));
        var confirm = document.createElement('input'); confirm.type = 'checkbox';
        var label = el('label', undefined, 'setup-option'); label.append(confirm, el('span', t('zone_confirm')));
        homeyGroup.appendChild(label);
        homeyGroup.appendChild(el('p', t('feed_short'), 'setup-notice warning'));
        var recovery = el('details', undefined, 'setup-recovery');
        recovery.append(el('summary', t('if_readings_stop')), el('p', t('feed_recovery')));
        homeyGroup.appendChild(recovery); shell.appendChild(homeyGroup);
        var feedStatus = el('div', '', 'setup-feed-status'); feedStatus.setAttribute('aria-live', 'polite');
        shell.appendChild(feedStatus);
        var verify = button(t('start_updates'), function () { busy(verify, async function () {
            feedStatus.replaceChildren();
            var result;
            try { result = await emit('activate_indoor', draft()); } catch (err) {
                var status = await emit('indoor_status').catch(function () { return null; });
                if (!status) {
                    feedStatus.textContent = t('unknown_state');
                } else if (status.config?.state === 'active') {
                    active = true;
                    config = status.config;
                    var same = selected.length === config.sensors.length && selected.every(function (s) {
                        return config.sensors.some(function (r) { return key(s) === key(r); });
                    });
                    activeMessage = status.state === 'active' ? 'active_note' : 'retry_feed';
                    feedStatus.textContent = same ? t(activeMessage) : t('previous_feed');
                    if (same) {
                        // The saved feed owns retries. Continue to review without
                        // resending the activation or claiming confirmed delivery.
                        verify.dataset.caption = t('next');
                        verify.onclick = function () { finish(heating); };
                    }
                } else {
                    config = status.config;
                    active = false;
                    throw err;
                }
                var details = el('details');
                details.append(el('summary', t('details')), el('div', err.message || String(err)));
                feedStatus.appendChild(details);
                feedStatus.scrollIntoView?.({block: 'nearest'});
                return;
            }
            activeMessage = 'active_note';
            active = true; config = draft(); config.state = 'active';
            clear(t('heating'), '');
            var success = el('section', undefined, 'setup-success'); success.setAttribute('role', 'status');
            var check = el('div', '', 'setup-success-check'); check.setAttribute('aria-hidden', 'true');
            success.append(check, el('h2', t('success_title')), el('p', t('success_description')));
            var reading = el('div', undefined, 'setup-success-reading');
            reading.append(el('strong', degrees(result.measured)), el('span', t('success_received')));
            success.appendChild(reading);
            success.appendChild(el('p', selected.length === 1 ? t('success_one') : selected.length + ' ' + t('success_many'), 'setup-success-sensors'));
            shell.appendChild(success);
            shell.appendChild(button(t('next'), function () { finish(heating); }, true));
            navigation.hidden = true;
        }); }, true);
        verify.disabled = true; confirm.onchange = function () { verify.disabled = !confirm.checked; };
        shell.appendChild(verify); back(picker);
    }
    function handover() {
        clear(t('heating'), t('return_nibe'));
        shell.appendChild(el('p', t('handover_hint')));
        var confirmed = document.createElement('input'); confirmed.type = 'checkbox';
        var label = el('label', undefined, 'setup-option'); label.append(confirmed, document.createTextNode(' ' + t('handover_confirm')));
        shell.appendChild(label);
        var stop = button(t('verify'), function () { busy(stop, async function () {
            await emit('deactivate_indoor'); active = false; config = null; useHomey = false;
            var previous = heating.sources.querySelector('input[data-source][value="' + (options.indoorNativeAddress || 116) + '"]');
            if (!previous) {
                previous = document.createElement('input'); previous.type = 'radio'; previous.hidden = true;
                previous.name = 'source:measure_temperature'; previous.dataset.source = 'measure_temperature';
                previous.value = String(options.indoorNativeAddress || 116); heating.sources.appendChild(previous);
            }
            heating.sources.querySelectorAll('input[data-source]').forEach(function (r) { r.checked = r === previous; });
            temperature();
        }); }, true);
        var pause = button(t('pause_offline'), function () { busy(pause, async function () {
            await emit('pause_indoor');
            active = false;
            config.state = 'pending';
            Homey.done();
        }); });
        var hint = el('p', t('pause_hint'));
        stop.disabled = pause.disabled = true;
        confirmed.onchange = function () { stop.disabled = pause.disabled = !confirmed.checked; };
        pause.hidden = hint.hidden = true;
        shell.append(stop, hint, pause);
        emit('indoor_status').then(function (status) {
            stop.hidden = status.online === false;
            pause.hidden = hint.hidden = !stop.hidden;
        }).catch(fail);
        back(temperature);
    }
    // Each section has an explicit, validated snapshot. Hidden form controls
    // are parked for Back, never evidence that a section is ready.
    function selectedHeating() {
        return sections.find(function (s) { return s.role === 'heating'; });
    }
    function state(s) {
        if (s.content) return JSON.stringify(tankValue(s.content.dataset.tank));
        var sources = [s.zones, s.sources].map(function (node) {
            var picked = node && node.querySelector('input:checked');
            return picked && picked.value;
        });
        return JSON.stringify([sources, useHomey, useHomey && selected.map(key), active, discardPending]);
    }
    function valid(s) {
        if (s.content) return !s.content.querySelector('input:invalid');
        return (!s.zones || s.zones.querySelector('input:checked')) && (!useHomey || validated);
    }
    function complete(s) {
        return valid(s) && ready[s.id] === state(s);
    }
    function describe(s) {
        if (s.content) {
            var select = s.content.querySelector('select');
            return select.value === 'custom' ? s.content.querySelector('.tank-litres').value + ' L'
                : select.selectedOptions[0].textContent;
        }
        var source = s.sources.querySelector('input:checked');
        var sensors = selected.map(function (ref) {
            var item = inventory.find(function (r) { return key(r) === key(ref); });
            return item && item.name;
        }).filter(Boolean);
        var nativeLabel = source ? source.closest('label')?.textContent.trim() || t('nibe')
            : s.sources.querySelector('.register-desc')?.textContent || t('nibe');
        return [zoneLabel() && t('thermostat_zone_review').replace('__zone__', zoneLabel()),
            useHomey ? sensors.join(', ') || t('homey') : nativeLabel].filter(Boolean).join(' · ');
    }
    function finish(s) {
        if (!valid(s)) {
            s.content?.querySelector('input:invalid')?.reportValidity();
            return;
        }
        ready[s.id] = state(s);
        if (s.content) s.content.rememberTank();
        if (sections.length === 1) review(); else hub();
    }
    function open(section) {
        if (section.role === 'heating') {
            heating = section;
            if (section.zones) zones(); else temperature();
            return;
        }
        clear(section.title, t('tank_detail'));
        shell.appendChild(section.content);
        section.content.refreshTank();
        shell.appendChild(button(t(options.mode === 'repair' ? 'review_changes' : 'save_section'),
            function () { finish(section); }, true));
        back(returnToTasks);
    }
    function selection() {
        shell.hidden = true; navigation.hidden = true;
        Array.from(form.children).forEach(function (n) {
            if (n !== shell && n !== parking) n.hidden = false;
        });
        if (options.consent) options.consent.hidden = true;
        generation++;
        view.querySelector('.pair-hero').classList.remove('setup-hero', 'setup-source-hero');
        heading(originalTitle, originalIntro);
        options.restore?.();
    }
    function returnToTasks() {
        if (sections.length > 1) hub(); else selection();
    }
    function sectionLink(section, subtitle, marker) {
        var menu = button('', function () { open(section); });
        menu.className = 'setup-menu';
        menu.dataset.role = section.role;
        var text = el('span');
        text.append(el('strong', section.title), el('small', subtitle));
        menu.append(nibeIcon(section.role), text, el('span', marker));
        shell.appendChild(menu);
    }
    function hub() {
        clear(t('title'), t('intro'));
        sections.forEach(function (s) {
            var subtitle = complete(s) ? describe(s) : s.role === 'heating' ? t('source_homey_desc') : t('tank_detail');
            if (s.content && !valid(s)) subtitle = t('volume_range');
            sectionLink(s, subtitle, complete(s) ? t('ready') : t('needs_setup'));
        });
        var next = button(t('review'), review, true);
        next.disabled = !sections.every(complete);
        shell.appendChild(next);
        back(selection);
    }
    function review() {
        if (!sections.every(complete)) { hub(); return; }
        clear(t('review'), t('review_hint'));
        back(function () {
            if (sections.length === 1) open(sections[0]); else returnToTasks();
        });
        var summary = options.summary();
        summary.forEach(function (item) {
            var section = sections.find(function (s) { return s.role === item.role; });
            if (section) sectionLink(section, describe(section), '');
            else {
                var row = el('div', undefined, 'review-device');
                row.append(nibeIcon(item.role), el('strong', item.name));
                shell.appendChild(row);
            }
        });
        if (options.address) shell.appendChild(el('p', options.address, 'register-desc'));
        if (selectedHeating() && (useHomey || discardPending)) {
            var message = discardPending ? t('discard_pending') : active ? t(activeMessage) : options.mode === 'pair' ? t('pending_hint') : t('pending_note');
            shell.appendChild(el('p', message, 'setup-notice'));
        }
        if (options.consent) {
            options.consent.hidden = false;
            options.consent.style.display = 'block';
            shell.appendChild(options.consent);
        }
        if (options.mode === 'repair') {
            repairPreview();
            return;
        }
        var progress = el('div', '', 'setup-progress');
        progress.setAttribute('role', 'status');
        shell.appendChild(progress);
        var save = button(t('add_count') + ' (' + summary.length + ')', function () {
            busy(save, async function () {
                if (!sections.every(complete)) { hub(); return; }
                await options.commit(function (done, remaining) {
                    sections = sections.filter(function (section) {
                        return options.summary().some(function (current) { return current.role === section.role; });
                    });
                    shell.querySelectorAll('.setup-menu').forEach(function (menu) {
                        if (!sections.some(function (s) { return s.role === menu.dataset.role; })) {
                            menu.disabled = true;
                            menu.lastElementChild.textContent = t('added');
                        }
                    });
                    progress.textContent = t('added') + ' · ' + done.join(', ') + '. '
                        + t('remaining') + ' · ' + remaining.join(', ');
                    if (remaining.length) save.dataset.caption = t('add_remaining') + ' (' + remaining.length + ')';
                });
            });
        }, true);
        shell.appendChild(save);
    }
    function repairPreview() {
        var draft = options.choices();
        draft.discardPending = discardPending;
        var panel = el('section', undefined, 'setup-preview');
        panel.setAttribute('aria-live', 'polite');
        shell.appendChild(panel);
        var retry = button(Homey.__('pair.detect.retry'), repairPreviewRetry);
        shell.appendChild(retry);
        function repairPreviewRetry() { panel.remove(); retry.remove(); repairPreview(); }
        var viewId = generation;
        busy(retry, async function () {
            var plan = await emit('preview_selection', draft);
            if (viewId !== generation) return;
            retry.remove();
            var confirm;
            if (plan.add.length) panel.appendChild(el('p', t('additions') + ' · ' + plan.add.join(', ')));
            if (plan.remove.length) {
                panel.appendChild(el('p', t('removals') + ' · ' + plan.remove.join(', '), 'setup-notice warning'));
                panel.appendChild(el('p', Homey.__('pair.features.insights_note')));
                var label = el('label', undefined, 'setup-option');
                confirm = document.createElement('input'); confirm.type = 'checkbox';
                label.append(confirm, el('span', t('confirm_remove')));
                panel.appendChild(label);
            } else if (!plan.add.length) panel.appendChild(el('p', t('no_features')));
            var save = button(t(plan.unchanged ? 'done' : 'save_changes'), function () {
                busy(save, async function () {
                    try {
                        await options.commit(Object.assign({}, draft, {token: plan.token, confirmRemoval: !!confirm?.checked}));
                    } catch (err) {
                        // A partial apply can change the next plan. Never replay a stale confirmation.
                        save.remove();
                        panel.before(error);
                        error.scrollIntoView?.({block: 'nearest'});
                        panel.after(retry);
                        fail(err);
                    }
                });
            }, true);
            if (confirm) {
                save.disabled = true;
                confirm.onchange = function () { save.disabled = !confirm.checked; };
            }
            shell.appendChild(save);
        });
    }
    api.start = function (entries) {
        sections = entries;
        heating = selectedHeating();
        sections.forEach(function (s) {
            if (s.sources) parking.appendChild(s.sources);
            if (s.zones) parking.appendChild(s.zones);
            if (s.content) parking.appendChild(s.content);
        });
        if (!sections.length) review();
        else if (sections.length === 1) open(sections[0]);
        else hub();
    };
    api.indoorConfig = function () { return selectedHeating() && useHomey && validated ? draft() : null; };
}

// Zone cards for the thermostat target, or null when there is nothing to ask: one zone (or none)
// is not a choice. The radios carry data-source so the views' commit picks them up like any other
// source choice; `stored` preselects a zone the user already chose (Repair).
function nibeZoneCards(sources, options) {
    if (!sources || sources.length < 2) return null;
    var box = document.createElement('div');
    var known = sources.some(function (s) { return s.address === options.stored; });
    sources.forEach(function (source) {
        var card = document.createElement('div');
        card.className = 'setup-source-card';
        var label = document.createElement('label'); label.className = 'setup-source-label';
        var radio = document.createElement('input'); radio.type = 'radio';
        radio.name = options.name; radio.value = String(source.address);
        radio.dataset.source = 'target_temperature'; radio.dataset.label = source.label;
        if (options.device !== undefined) radio.dataset.device = options.device;
        radio.checked = known && source.address === options.stored;
        var copy = document.createElement('span'); copy.className = 'setup-source-copy';
        var title = document.createElement('span'); title.className = 'setup-source-title'; title.textContent = source.label;
        copy.appendChild(title);
        if (source.value !== undefined && source.value !== null) {
            var target = document.createElement('span'); target.className = 'setup-source-description';
            target.textContent = Homey.__('pair.setup.thermostat_zone_target').replace('__value__', source.value);
            copy.appendChild(target);
        }
        label.append(radio, copy); card.appendChild(label); box.appendChild(card);
    });
    var mark = function () {
        box.querySelectorAll('.setup-source-card').forEach(function (card) {
            card.classList.toggle('is-selected', !!card.querySelector('input:checked'));
        });
    };
    box.addEventListener('change', mark); mark();
    return box;
}

// A source's label in the user's language. The driver localises only en/sv, so the two families
// shown everywhere get keys of their own. A wireless slot is deliberately unnumbered: NIBE's slot
// order matches neither zones nor menu 5.4, so the reading beside it is what identifies it.
function nibeSourceLabel(source) {
    if (source.address === 116) return Homey.__('pair.setup.source_cs1');
    if (source.address >= 2800 && source.address <= 2878) return Homey.__('pair.setup.source_wireless');
    return source.label;
}
