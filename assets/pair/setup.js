/* Shared pairing/Repair navigation. Sections stay mounted so Back preserves drafts. */
/* global Homey */
/* eslint-disable no-unused-vars */
function NibeSetup(options) {
    var api = this;
    var t = function (key) { return Homey.__('pair.setup.' + key); };
    var originalTitle = Homey.__(options.mode === 'pair' ? 'pair.devices.title' : 'pair.features.title');
    var originalIntro = Homey.__(options.mode === 'pair' ? 'pair.devices.intro' : 'pair.features.intro');
    var view = document.getElementById(options.mode === 'pair' ? 'nibe-pair-setup' : 'nibe-repair-setup');
    var form = view.querySelector('form');
    var navigation = el('nav', undefined, 'setup-navigation'); navigation.hidden = true;
    // Back goes in Homey's title row (#hy-header, part of this page), mirroring the close X that
    // Homey draws above the page. Without that header (a browser preview) it leads the intro.
    function placeNavigation() {
        var header = document.getElementById('hy-header');
        if (header && navigation.parentNode !== header) {
            header.appendChild(navigation); navigation.classList.add('in-header');
            // Homey sets the title after us, and Back comes and goes: fit again on either.
            new MutationObserver(fitHeader).observe(header, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden']});
            window.addEventListener('resize', fitHeader);
        }
        else if (!header && !navigation.parentNode) view.querySelector('.pair-hero').before(navigation);
    }
    placeNavigation();
    // Shared progress indicator, hidden by every new screen.
    var stepsBar = el('div', undefined, 'setup-steps'); stepsBar.hidden = true;
    view.querySelector('.pair-hero').prepend(stepsBar);
    var shell = document.createElement('div');
    shell.className = 'setup-shell';
    shell.hidden = true;
    form.appendChild(shell);
    var parking = document.createElement('div'); parking.hidden = true; form.appendChild(parking);
    var sections = [];
    var ready = {};
    var config = options.indoorSensors || null;
    var useHomey = !!config && config.state !== 'read';
    // Homey sensors only read, for Autopilot (indoor state `read`): never sent to the pump.
    var readHomey = !!config && config.state === 'read';
    var selected = (config && config.sensors || []).slice();
    var inventory = [];
    var validated = false;
    var heating;
    var active = config && config.state === 'active';
    if (readHomey) validated = true;
    var error;
    function el(tag, text, cls) {
        var node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    }
    /** A text action ("Change", "How do they differ?"): not one of Homey's full-size buttons. */
    function smallAction(text, fn) {
        var b = el('button', text, 'setup-small-action hy-nostyle'); b.type = 'button'; b.onclick = fn; return b;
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
        view.querySelector('.pair-hero-title').textContent = title;
        view.querySelector('.pair-hero-sub').textContent = intro || '';
    }
    function clear(title, intro) {
        sections.forEach(park);
        if (options.consent) parking.appendChild(options.consent);
        placeNavigation(); navigation.replaceChildren(); navigation.hidden = false;
        shell.replaceChildren();
        shell.inert = false;
        shell.hidden = false;
        Array.from(form.children).forEach(function (n) { if (n !== shell) n.hidden = true; });
        view.querySelector('.pair-hero').classList.remove('setup-source-hero');
        view.querySelector('.pair-hero').classList.add('setup-hero');
        stepsBar.hidden = true;
        heading(title, intro);
        var hero = view.querySelector('.pair-hero');
        hero.tabIndex = -1;
        hero.focus({preventScroll: true});
        for (var node = hero.parentElement; node; node = node.parentElement) node.scrollTop = 0;
        error = el('p', '', 'setup-error'); error.setAttribute('role', 'alert'); shell.appendChild(error);
    }
    function fail(err) { error.textContent = err && err.message || String(err); }
    // Setup holds Heating drafts until the owner explicitly verifies. Summary edits save separately.
    function resetDraft(state) {
        state.picked = false;
        state.choice = state.status ? state.status.mode : 'off';
        state.range = state.saved && state.saved.range;
        state.curve = state.saved && state.saved.curve;
    }
    var LOCAL = {smart_choose: true, hotwater_household: true, hotwater_comfort: true, hotwater_legionella: true, heating_range: true, heating_curve: true};
    function emit(event, data, commit) {
        // Pairing has no device, so no curve history: the status smart_status gave, if any.
        if (options.mode === 'pair' && event === 'heating_curve_status') return Promise.resolve(ap.status && ap.status.curve || null);
        if (event === 'solar_save' && !commit && options.mode === 'pair') {
            solarDraft.pending = ap.role;
            return Promise.resolve(true);
        }
        if (options.mode === 'pair' && LOCAL[event]) {
            var saved = ap.saved = ap.saved || {};
            if (event === 'smart_choose') saved.mode = data.value;
            else if (event === 'hotwater_household') saved.household = data;
            else if (event === 'heating_range') saved.range = data.value;
            else if (event === 'heating_curve') saved.curve = data.value;
            else if (event === 'hotwater_legionella') saved.legionella = data;
            else saved.comfort = data.value;
            return Promise.resolve(true);
        }
        return new Promise(function (resolve, reject) {
            var slow = event === 'activate_indoor' || event === 'activate_autopilot' || event === 'solar_scan' || event === 'hotwater_learned';
            var timeout = setTimeout(function () { reject(new Error(t('request_timeout'))); }, slow ? 45000 : 20000);
            Homey.emit(event, data || {}, function (err, result) {
                clearTimeout(timeout); if (err) reject(err); else resolve(result);
            });
        });
    }
    function busy(b, job) {
        // Leave the form values enabled for selection serialization. Re-enabling all controls
        // after a read can also undo validation (e.g. a picker with no sensors selected).
        var previous = navigation.querySelector('button');
        if (previous) previous.disabled = true;
        b.disabled = true;
        shell.inert = true;
        var caption = b.textContent; var message = error;
        b.textContent = t('checking'); message.textContent = '';
        return job().catch(function (err) {
            message.textContent = err && err.message || String(err);
            if (b.isConnected) { b.before(message); message.scrollIntoView?.({block: 'nearest'}); }
        }).finally(function () {
            if (message === error) shell.inert = false;
            if (previous) previous.disabled = false;
            b.disabled = false; b.textContent = caption;
        });
    }
    function back(fn) {
        // "‹ Back" in Homey's title row (the label is CSS, from aria-label). Not Homey's button
        // class: its secondary style greyed the control out on the Homey.
        var b = el('button', undefined, 'setup-back hy-nostyle'); b.type = 'button'; b.onclick = fn;
        b.setAttribute('aria-label', t('back')); b.title = t('back');
        b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg>';
        navigation.appendChild(b);
        fitHeader();
    }
    // The title stays centred and clear of Back on both sides. When it would not fit beside
    // "‹ Back", Back keeps only its chevron, as on the iPhone; a title still too long shortens.
    function fitHeader() {
        var header = navigation.parentNode;
        var h1 = header && header.querySelector && header.querySelector('.homey-title');
        var span = document.getElementById('hy-header-title');
        if (!navigation.classList.contains('in-header') || !h1 || !span) return;
        navigation.classList.remove('is-short');
        for (var pass = 0; pass < 2; pass++) {
            var side = navigation.hidden || !navigation.firstChild ? '' : (navigation.offsetLeft + navigation.offsetWidth + 8) + 'px';
            h1.style.setProperty('padding-left', side, side ? 'important' : '');
            h1.style.setProperty('padding-right', side, side ? 'important' : '');
            if (!side || span.scrollWidth <= span.clientWidth || pass) break;
            navigation.classList.add('is-short');
        }
    }
    function draft() { return {sensors: selected.slice(), state: 'pending'}; }
    function key(s) { return s.deviceId + ':' + s.capabilityId; }
    function nativeMode() {
        if (active) { handover(temperature); return; }
        useHomey = false; validated = false; temperature();
    }
    function sourcePrompt(text) {
        var prompt = heating.sources.querySelector('.register-sources > .register-desc');
        if (prompt && heating.sources.querySelector('input[data-source]')) prompt.textContent = text;
    }
    function temperature() {
        clear(t('heating'), t('source_intro'));
        if (heating.sources) sourcePrompt(Homey.__('pair.sources.prompt'));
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
        nativeCard.appendChild(heating.sources);
        shell.appendChild(nativeCard);

        var homeyCard = el('div', undefined, 'setup-source-card' + (useHomey ? ' is-selected' : ''));
        var label = el('label', undefined, 'setup-source-label');
        var h = document.createElement('input'); h.type = 'radio'; h.name = 'temperature-mode'; h.checked = useHomey;
        h.onchange = function () { useHomey = true; temperature(); };
        var text = el('span', undefined, 'setup-source-copy');
        text.append(el('span', t('homey'), 'setup-source-title'),
            el('span', t('source_homey_desc'), 'setup-source-description'));
        label.append(h, text); homeyCard.appendChild(label); shell.appendChild(homeyCard);
        if (active) shell.appendChild(el('p', t('active_note')));
        if (options.mode === 'repair' && config) {
            var statusBox = el('div', undefined, 'register-desc'); shell.appendChild(statusBox);
            emit('indoor_status').then(function (status) {
                statusBox.textContent = 'BT50: ' + (status.measured === null ? '—' : status.measured + ' °C')
                    + ' · ' + t('zone_temperature') + ': ' + (status.zone === null ? '—' : status.zone + ' °C');
                if (status.message) statusBox.appendChild(el('p', status.message));
            }).catch(function (err) { statusBox.textContent = err.message || String(err); });
        }
        var next = button(useHomey ? t('choose_sensors') : flowing() ? t('next') : t('save_section'), function () {
            if (useHomey) picker(); else afterIndoor();
        }, true);
        shell.appendChild(next); back(flowing() ? steer : heating.zones ? zones : hub);
    }
    // Which zone the thermostat sets: its own step, before the temperature source, and only on a
    // pump with two or more zones. Continue stays disabled until a zone is picked.
    function zones() {
        clear(t('heating'), t('thermostat_zone_intro'));
        view.querySelector('.pair-hero-title').textContent = t('thermostat_zone_title');
        view.querySelector('.pair-hero-title').hidden = false;
        view.querySelector('.pair-hero').classList.add('setup-source-hero');
        shell.appendChild(heating.zones);
        var next = button(t('next'), function () { if (flowing()) steer(); else temperature(); }, true);
        var update = function () { next.disabled = !heating.zones.querySelector('input:checked'); };
        heating.zones.onchange = update; update();
        shell.appendChild(next); back(hub);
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
        var showAll = false; var page = 0; var onlySelected = false;
        var next = button(t('review_sensors'), function () { busy(next, async function () {
            var result = await emit('validate_indoor_sensors', draft());
            config = result.config; validated = true; reviewSensors(result.value);
        }); }, true);
        shell.append(search, filters, picked, next, results);
        back(apMode() && flowing() ? apIndoor : temperature);
        function normalized(text) { return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
        function fill(select, title, values) {
            select.replaceChildren(new Option(title, ''));
            values.forEach(function (v) { select.appendChild(new Option(v, v)); });
        }
        function draw() {
            var browsing = !!search.value.trim() || showAll || onlySelected;
            filters.hidden = !browsing;
            picked.replaceChildren(); results.replaceChildren(); next.disabled = selected.length === 0;
            selected.forEach(function (ref) {
                var s = inventory.find(function (r) { return key(r) === key(ref); });
                var roomName = s && s.room.split(' / ').slice(-1)[0];
                var chip = button((s ? s.name + ' · ' + roomName : t('missing')) + ' ×', function () {
                    selected = selected.filter(function (r) { return key(r) !== key(ref); }); validated = false; draw();
                });
                chip.classList.add('setup-chip'); picked.appendChild(chip);
            });
            if (selected.length) {
                var showSelected = smallAction(onlySelected ? t('all_matches') : t('selected_only'), function () {
                    onlySelected = !onlySelected; page = 0; draw();
                });
                picked.appendChild(showSelected);
            }
            if (!browsing) { results.appendChild(button(t('show_all'), function () { showAll = true; draw(); })); return; }
            var query = normalized(search.value.trim());
            var matches = inventory.filter(function (s) {
                return (!query || normalized([s.name, s.room, s.type, s.app, s.capabilityId].join(' ')).includes(query))
                    && (!room.value || s.room === room.value || s.room.startsWith(room.value + ' / '))
                    && (!type.value || s.type === type.value)
                    && (!onlySelected || selected.some(function (r) { return key(r) === key(s); }));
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
                input.disabled = !valid && !input.checked;
                input.onchange = function () {
                    selected = selected.filter(function (r) { return key(r) !== key(s); });
                    if (input.checked) selected.push({deviceId: s.deviceId, capabilityId: s.capabilityId});
                    validated = false; draw();
                };
                var info = el('span', s.name);
                info.appendChild(el('small', [s.type, s.app].join(' · ')));
                info.appendChild(el('small', s.updatedAt ? new Date(s.updatedAt).toLocaleString() : t('unknown_age')));
                var reading = valid ? s.value + ' °C' : t('unavailable');
                row.append(input, info, el('span', reading)); results.appendChild(row);
            });
            if (matches.length > 8) {
                var pager = el('div', undefined, 'setup-actions');
                var prev = button(t('previous_page'), function () { page--; draw(); }); prev.disabled = page === 0;
                var more = button(t('next'), function () { page++; draw(); }); more.disabled = (page + 1) * 8 >= matches.length;
                pager.append(prev, el('span', (page + 1) + ' / ' + Math.ceil(matches.length / 8)), more); results.appendChild(pager);
            }
        }
        search.oninput = function () { page = 0; draw(); }; room.onchange = type.onchange = function () { page = 0; draw(); };
        var refresh = smallAction(t('refresh'), function () { busy(refresh, load); });
        shell.appendChild(refresh);
        async function load() {
            inventory = await emit('get_indoor_sensors');
            fill(room, t('all_rooms'), Array.from(new Set(inventory.map(function (s) { return s.room; }))));
            fill(type, t('all_types'), Array.from(new Set(inventory.map(function (s) { return s.type; }))).sort());
            draw();
        }
        draw(); busy(refresh, load);
    }
    function reviewSensors(value) {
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
            row.append(copy, el('span', sensor.value + ' °C', 'setup-review-value'));
            list.appendChild(row);
        });
        group.appendChild(list); shell.appendChild(group);
        var summary = el('section', undefined, 'setup-temperature-summary');
        summary.append(el('h3', selected.length > 1 ? t('average') : t('temperature')),
            el('strong', value + ' °C'));
        if (selected.length > 1) summary.appendChild(el('p', t('review_intro')));
        shell.appendChild(summary);
        if (apMode() && flowing()) {
            shell.appendChild(el('p', a('indoor_read_hint')));
            shell.appendChild(button(t('next'), afterApIndoor, true));
        } else if (options.mode === 'pair') {
            shell.appendChild(el('p', t('pending_hint')));
            shell.appendChild(button(t('save_section'), function () { ready[heating.id] = true; hub(); }, true));
        } else if (flowing()) shell.appendChild(button(t('next'), afterIndoor, true));
        else shell.appendChild(button(t('setup_pump'), prepare, true));
        back(picker);
    }
    function prepare() {
        clear(t('heating'), t('setup_pump'));
        view.querySelector('.pair-hero-title').textContent = t('setup_pump');
        view.querySelector('.pair-hero-sub').textContent = t('pump_intro');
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
        homeyGroup.appendChild(el('p', t('feed_short'), 'setup-feed-summary'));
        var recovery = el('details', undefined, 'setup-recovery');
        recovery.append(el('summary', t('if_readings_stop')), el('p', t('feed_recovery')));
        homeyGroup.appendChild(recovery); shell.appendChild(homeyGroup);
        var feedStatus = el('p', '', 'setup-feed-status'); feedStatus.setAttribute('aria-live', 'polite');
        shell.appendChild(feedStatus);
        var verify = button(t('verify'), function () { busy(verify, async function () {
            var result;
            try { result = await emit('activate_indoor', draft()); } catch (err) {
                var status = await emit('indoor_status').catch(function () { return null; });
                if (status && status.config && status.config.state === 'active') {
                    active = true; feedStatus.textContent = t('active_note');
                }
                throw err;
            }
            active = true; config.state = 'active';
            clear(t('heating'), '');
            var success = el('section', undefined, 'setup-success'); success.setAttribute('role', 'status');
            var check = el('div', '✓', 'setup-success-check'); check.setAttribute('aria-hidden', 'true');
            success.append(check, el('h2', t('success_title')), el('p', t('success_description')));
            var reading = el('div', undefined, 'setup-success-reading');
            reading.append(el('strong', result.measured + ' °C'), el('span', t('success_received')));
            success.appendChild(reading);
            success.appendChild(el('p', selected.length === 1 ? t('success_one') : selected.length + ' ' + t('success_many'), 'setup-success-sensors'));
            shell.appendChild(success);
            shell.appendChild(button(t('next'), function () { ready[heating.id] = true; hub(); }, true));
            back(prepare);
        }); }, true);
        verify.disabled = true; confirm.onchange = function () { verify.disabled = !confirm.checked; };
        shell.appendChild(verify); back(picker);
    }
    function handover(then) {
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
            (typeof then === 'function' ? then : temperature)();
        }); }, true);
        stop.disabled = true; confirmed.onchange = function () { stop.disabled = !confirmed.checked; };
        shell.appendChild(stop); back(typeof then === 'function' ? then : temperature);
    }
    // ---- Heating Setup as one flow (Repair on Heating, where Smart mode is available): zone →
    // planner → comfort → readings and curve → pump check. Later visits open on the summary.
    function flowing() { return !!options.smart; }
    function afterIndoor() {
        if (!flowing()) { ready[heating.id] = true; hub(); return; }
        pumpStep();
    }
    /** The indoor feed still has to be started: Homey sensors chosen and reviewed now. */
    function indoorPending() { return useHomey && validated && !(flowing() && apMode()); }
    async function steer() {
        useAp('heating');
        clear(t('heating'), a('steer_intro'));
        heatingStep(a('steer_title'), 1);
        var loading = el('p', t('checking')); shell.appendChild(loading);
        back(heating.zones ? zones : ap.status && ap.status.mode === 'autopilot' ? summary : hub);
        try {
            var status = await smartStatus();
            if (!loading.isConnected) return;
            ap.status = status;
        } catch (err) { if (loading.isConnected) { loading.remove(); fail(err); } return; }
        loading.remove();
        var st = ap.status;
        if (!ap.picked) ap.choice = st.mode;
        var current = el('p', a('row_smart') + ' · ' + apBadge(st), 'register-desc');
        shell.append(current, smartPicker(st));
        shell.appendChild(smallAction(a('range_example'), function () { rangeStep(steer, steer, true); }));
        shell.appendChild(smallAction(a('compare_link'), compare));
        var go = button(plannerAction(st), function () {
            if (!apMode()) {
                if (st.mode === 'autopilot' && st.verified && !active && !readHomey) pumpStep();
                else temperature();
                return;
            }
            if (st.mode === 'autopilot' && st.verified) { summary(); return; }
            if (active && !apIndoor.seen) { readHomey = true; validated = true; }
            rangeThenCurve();
        }, true);
        go.dataset.planner = 'heating';
        go.disabled = ap.choice === 'test';
        shell.appendChild(go);
    }
    function heatingStep(title, step) {
        view.querySelector('.pair-hero').classList.add('setup-source-hero');
        view.querySelector('.pair-hero-title').textContent = title;
        if (step) progress(['planner', 'comfort', 'readings', 'pump'], step);
    }
    function startingHeating() {
        return apMode() && !(ap.status && ap.status.mode === 'autopilot' && ap.status.verified);
    }
    /** Autopilot: which indoor temperature it holds at the thermostat. Read only either way. */
    function apIndoor() {
        // Homey sensors sent as BT50 today: Autopilot keeps the same sensors, only read.
        if (active && !apIndoor.seen) { readHomey = true; validated = true; selected = (config && config.sensors || []).slice(); }
        apIndoor.seen = true;
        clear(t('heating'), a('indoor_intro'));
        view.querySelector('.pair-hero-title').textContent = a('indoor_title');
        view.querySelector('.pair-hero-title').hidden = false;
        view.querySelector('.pair-hero').classList.add('setup-source-hero');
        var choose = function (homey) { readHomey = homey; apIndoor(); };
        var nativeCard = el('div', undefined, 'setup-source-card' + (!readHomey ? ' is-selected' : ''));
        var native = el('label', undefined, 'setup-source-label');
        var n = document.createElement('input'); n.type = 'radio'; n.name = 'ap-indoor'; n.checked = !readHomey;
        n.onchange = function () { choose(false); };
        native.append(n, el('span', t('nibe'), 'setup-source-title'));
        nativeCard.appendChild(native);
        heating.sources.hidden = readHomey;
        heating.sources.classList.add('setup-native-detail');
        sourcePrompt(a('indoor_source_prompt'));
        nativeCard.appendChild(heating.sources);
        shell.appendChild(nativeCard);
        var homeyCard = el('div', undefined, 'setup-source-card' + (readHomey ? ' is-selected' : ''));
        var label = el('label', undefined, 'setup-source-label');
        var h = document.createElement('input'); h.type = 'radio'; h.name = 'ap-indoor'; h.checked = readHomey;
        h.onchange = function () { choose(true); };
        var text = el('span', undefined, 'setup-source-copy');
        var picked = readHomey && validated && selected.length;
        text.append(el('span', t('homey'), 'setup-source-title'),
            el('span', picked ? a('indoor_homey', {n: selected.length}) + ' · ' + a('indoor_homey_read') : a('indoor_homey_desc'), 'setup-source-description'));
        label.append(h, text); homeyCard.appendChild(label);
        if (readHomey) homeyCard.appendChild(smallAction(picked ? a('change_sensors') : t('choose_sensors'), picker));
        shell.appendChild(homeyCard);
        // Sent as BT50 today: with Autopilot the same sensors are only read, nothing to do on the pump.
        shell.appendChild(el('p', active ? a('indoor_bt50_note') : a('indoor_note'), 'register-desc'));
        shell.appendChild(button(t('next'), function () {
            if (readHomey && !picked) picker(); else afterApIndoor();
        }, true));
        back(startingHeating() ? readings : summary);
    }
    function afterApIndoor() {
        if (startingHeating()) readings(); else pumpStep();
    }
    // Small stroke icons for the explainers, drawn in currentColor.
    var ICONS = {
        thermostat: '<circle cx="12" cy="12" r="8"/><path d="M12 12l3-3"/><path d="M12 4v2M20 12h-2M12 20v-2M4 12h2"/>',
        range: '<path d="M12 4v16"/><path d="M8 7l4-3 4 3M8 17l4 3 4-3"/>',
        away: '<path d="M4 11l8-6 8 6v8H4z"/><path d="M14 19v-5h-4v5"/><path d="M17 4l3 3"/>',
        off: '<path d="M12 4v8"/><path d="M7 7a7 7 0 1 0 10 0"/>',
        yes: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
        no: '<path d="M7 12h10"/>',
    };
    function icon(name, cls) {
        var span = el('span', undefined, 'setup-icon' + (cls ? ' ' + cls : ''));
        span.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + '</svg>';
        return span;
    }
    /** The modes side by side, as a grid of what each one does. */
    function compare() {
        clear(a('cmp_title'), '');
        view.querySelector('.pair-hero-title').hidden = false;
        // Balanced against NIBE's own SPA info sheet (2025): SPA uses next-day prices, heats extra
        // when cheap and less when expensive, for heating, hot water, pool and cooling, at three levels.
        shell.appendChild(compareGrid([
            ['row_cheaper', {auto: true, spa: true, off: false}],
            ['row_covers', {auto: 'covers_auto', spa: 'covers_spa', off: false}],
            ['row_levels', {auto: 'levels_auto', spa: 'levels_spa', off: false}],
            ['row_starts', {auto: false, spa: true, off: true}],
            ['row_learns', {auto: true, spa: false, off: false}],
            ['row_forecast', {auto: true, spa: false, off: false}],
            ['row_price', {auto: true, spa: '!price_spot', off: false}],
            ['row_solar', {auto: true, spa: false, off: false}],
            ['row_homey_off', {auto: false, spa: true, off: true}],
        ], true));
        shell.appendChild(el('p', a('cmp_note'), 'register-desc'));
        back(steer);
    }
    /** Autopilot, SPA (where the pump has it) and Off as columns. Each row: what is true for each;
     *  a string is a yes with a qualifier, '!key' a no with one. */
    function compareGrid(rows, experimental) {
        var cols = [['auto', 'col_auto']];
        if (ap.status && ap.status.spa) cols.push(['spa', 'col_spa']);
        cols.push(['off', 'col_off']);
        var grid = el('div', undefined, 'setup-compare-grid');
        // Each row's label spans the grid; its marks sit under it, one per column.
        grid.style.gridTemplateColumns = 'repeat(' + cols.length + ', minmax(0, 1fr))';
        cols.forEach(function (c) {
            var head = el('strong', a(c[1]), 'setup-compare-head');
            if (c[0] === 'auto') {
                head.insertBefore(apMark(16, true), head.firstChild);
                if (experimental) head.appendChild(el('span', a('experimental'), 'setup-soon setup-compare-badge'));
            }
            grid.appendChild(head);
        });
        rows.forEach(function (r) {
            grid.appendChild(el('span', a(r[0]), 'setup-compare-label'));
            cols.forEach(function (c) {
                var v = r[1][c[0]];
                var cell = el('span', undefined, 'setup-compare-cell');
                if (typeof v === 'string') {
                    var no = v.charAt(0) === '!';
                    cell.appendChild(icon(no ? 'no' : 'yes', no ? 'is-no' : 'is-yes'));
                    cell.appendChild(el('small', a(no ? v.slice(1) : v)));
                    if (r[0] === 'row_covers' && c[0] === 'auto') cell.appendChild(el('small', a('covers_auto_soon'), 'setup-compare-soon'));
                }
                else cell.appendChild(icon(v ? 'yes' : 'no', v ? 'is-yes' : 'is-no'));
                grid.appendChild(cell);
            });
        });
        return grid;
    }
    /** Before Autopilot's pump checklist: it learns first, then acts; and what stays the owner's. */
    function expect() {
        clear(a('exp_title'), '');
        view.querySelector('.pair-hero-title').hidden = false;
        shell.appendChild(expectChart());
        // The Getting started widget (widgets/getting_started), and the daily timeline updates.
        var follow = el('div', undefined, 'setup-follow');
        var picture = document.createElement('picture');
        // Light or dark as Homey draws the page (scheme.js), not as the phone is set.
        var dark = document.documentElement.classList.contains('is-dark');
        var img = document.createElement('img');
        img.src = '../../../assets/pair/getting-started-' + (dark ? 'dark' : 'light') + '.png';
        img.alt = '';
        img.className = 'setup-follow-preview hy-nostyle';
        picture.append(img);
        var text = el('p', undefined, 'setup-follow-text');
        var parts = a('exp_follow').split('__widget__');
        text.append(document.createTextNode(parts[0]), el('strong', a('exp_widget')), document.createTextNode(parts[1] || ''));
        follow.append(picture, text);
        shell.appendChild(follow);
        shell.appendChild(el('h3', a('exp_control'), 'setup-tiles-title'));
        var tiles = el('div', undefined, 'setup-tiles');
        [['thermostat', 'ctl_thermostat'], ['range', 'ctl_range'], ['away', 'ctl_away'], ['off', 'ctl_off']].forEach(function (c) {
            var tile = el('div', undefined, 'setup-tile');
            tile.append(icon(c[0]), el('strong', a(c[1])), el('small', a(c[1] + '_sub')));
            tiles.appendChild(tile);
        });
        shell.appendChild(tiles);
        shell.appendChild(button(a('done'), summary, true));
        back(summary);
    }
    /** The four steps of Getting started (lib/autopilot/settling.ts) as indoor temperature over
     *  them: flat while learning, climbing into the band around the owner's temperature while
     *  settling, then held there. Saving is a lane of its own: it starts where the line enters the
     *  comfort range, partway through settling, and dips for expensive hours from there.
     *  Illustrative: no numbers but the ±1 °C the owner may see while settling. */
    function expectChart() {
        var card = el('div', undefined, 'setup-expect');
        var names = ['exp_learning', 'exp_settling', 'exp_calibrating', 'exp_done'];
        var subs = ['exp_learning_sub', 'exp_settling_sub', 'exp_calibrating_sub', 'exp_done_sub'];
        var head = el('div', undefined, 'setup-expect-row');
        names.forEach(function (n) { head.appendChild(el('strong', a(n))); });
        var s = svgEl('svg', {viewBox: '0 0 300 120', class: 'setup-expect-chart', 'aria-hidden': 'true'});
        for (var i = 0; i < 4; i++) s.appendChild(svgEl('rect', {x: i * 75 + 1, y: 4, width: 73, height: 5, rx: 2.5, class: 'is-step'}));
        // The Saving lane, from where the line enters the band to the end.
        s.appendChild(svgEl('rect', {x: 124, y: 14, width: 176, height: 5, rx: 2.5, class: 'is-saving'}));
        s.appendChild(svgEl('text', {x: 124, y: 29, 'font-size': 9.5, 'font-weight': 600, class: 'setup-expect-blue'}, a('exp_saving')));
        s.appendChild(svgEl('rect', {x: 75, y: 34, width: 225, height: 36, rx: 4, class: 'setup-expect-band'}));
        s.appendChild(svgEl('line', {x1: 0, x2: 300, y1: 52, y2: 52, class: 'setup-expect-target'}));
        s.appendChild(svgEl('text', {x: 196, y: 84, 'text-anchor': 'middle', 'font-size': 9.5, class: 'setup-expect-blue'}, '± 1 °C'));
        for (var k = 1; k < 4; k++) s.appendChild(svgEl('line', {x1: k * 75, x2: k * 75, y1: 14, y2: 112, class: 'setup-expect-grid'}));
        s.appendChild(svgEl('path', {d: 'M2 94 C20 90 35 98 52 93 S70 92 76 92 C100 90 112 64 124 66', class: 'setup-expect-line'}));
        s.appendChild(svgEl('path', {d: 'M124 66 C140 62 146 56 156 58 S170 70 178 66 S196 48 210 52 S228 62 236 58 S250 44 262 46 S276 60 286 56 S296 52 298 52',
            class: 'setup-expect-saving'}));
        var foot = el('div', undefined, 'setup-expect-row is-sub');
        subs.forEach(function (n) { foot.appendChild(el('small', a(n))); });
        card.append(head, s, foot, el('p', a('exp_saving_note'), 'setup-expect-note'));
        return card;
    }
    // ---- Comfort range: one explained choice per range, with an example day. The numbers come
    // from the live planner's limits (smart_status `ranges`), so the text says what it will do.
    var RANGE_IDS = ['comfortable', 'save_some', 'save_most'];
    /** An example day for a range: price (a cheap night, an expensive evening) and indoor moving
     *  within the range, as a share of it. Each day averages zero, as every range holds your
     *  temperature over the day: Comfort barely moves, Balanced about 1 °C each way (as its text
     *  says), Savings a few degrees. Illustrative, and labelled so. */
    var EXAMPLE_PRICE = [1.0, 0.95, 0.92, 0.9, 0.92, 1.0, 1.3, 1.7, 1.8, 1.5, 1.4, 1.35, 1.4, 1.6, 1.9, 2.2, 2.5, 2.7, 2.6, 2.3, 2.0, 1.8, 1.6, 1.3];
    var EXAMPLE_MOVE = {
        comfortable: [-0.18, -0.12, -0.05, 0.04, 0.13, 0.21, 0.26, 0.24, 0.18, 0.15, 0.13, 0.12, 0.15, 0.18, 0.17, 0.06, -0.07, -0.18, -0.27, -0.31, -0.29, -0.24, -0.18, -0.18],
        save_some: [-0.07, -0.02, 0.05, 0.13, 0.18, 0.23, 0.24, 0.2, 0.14, 0.1, 0.08, 0.1, 0.13, 0.15, 0.11, 0.01, -0.12, -0.23, -0.3, -0.33, -0.3, -0.23, -0.15, -0.09],
        save_most: [-0.1, -0.01, 0.1, 0.22, 0.31, 0.38, 0.41, 0.36, 0.26, 0.19, 0.17, 0.19, 0.24, 0.26, 0.17, -0.01, -0.24, -0.42, -0.54, -0.58, -0.54, -0.42, -0.26, -0.15],
    };
    var SVG = 'http://www.w3.org/2000/svg';
    function svgEl(tag, attrs, text) {
        var n = document.createElementNS(SVG, tag);
        Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
        if (text !== undefined) n.textContent = text;
        return n;
    }
    /** A smooth path through points: monotone cubic, so it never overshoots a value it passes. */
    function smooth(pts) {
        var n = pts.length, d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
        if (n < 2) return d;
        var dx = [], m = [], t = [], i;
        for (i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
        t[0] = m[0]; t[n - 1] = m[n - 2];
        for (i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
        for (i = 0; i < n - 1; i++) {
            if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
            var p = t[i] / m[i], q = t[i + 1] / m[i], h = p * p + q * q;
            if (h > 9) { var k = 3 / Math.sqrt(h); t[i] = k * p * m[i]; t[i + 1] = k * q * m[i]; }
        }
        for (i = 0; i < n - 1; i++)
            d += 'C' + (pts[i][0] + dx[i] / 3).toFixed(1) + ' ' + (pts[i][1] + t[i] * dx[i] / 3).toFixed(1) + ' '
                + (pts[i + 1][0] - dx[i] / 3).toFixed(1) + ' ' + (pts[i + 1][1] - t[i + 1] * dx[i] / 3).toFixed(1) + ' '
                + pts[i + 1][0].toFixed(1) + ' ' + pts[i + 1][1].toFixed(1);
        return d;
    }
    /** The example-day chart, made once per step: `show` moves it to another range. The indoor
     *  curve morphs from the shape it shows to the new one (about half a second, eased); with
     *  reduced motion it switches at once. Each range is on its own scale, so the band fills the
     *  chart and the ± labels give its size. */
    function rangeChart() {
        // Indoor on top, the price in its own low lane under it, so the two lines never cross.
        var W = 340, L = 6, R = W - 36, T = 8, B = 96, mid = (T + B) / 2, PT = B + 14, PB = PT + 24, H = PB + 18;
        var svg = svgEl('svg', {viewBox: '0 0 ' + W + ' ' + H, 'class': 'setup-range-chart', role: 'img', 'aria-label': a('range_example')});
        var x = function (h) { return L + (R - L) * h / 23; };
        var yt = function (share) { return mid - share * (B - T) / 2 / 1.25; };
        var yp = function (p) { return PB - (PB - PT) * (p - 0.8) / 2; };
        svg.appendChild(svgEl('rect', {x: L, y: yt(1), width: R - L, height: yt(-1) - yt(1), rx: 4, 'class': 'setup-range-band'}));
        svg.appendChild(svgEl('line', {x1: L, x2: R, y1: mid, y2: mid, 'class': 'setup-range-target'}));
        var top = svg.appendChild(svgEl('text', {x: R + 6, y: yt(1) + 4, 'class': 'setup-range-edge'}, ''));
        var bottom = svg.appendChild(svgEl('text', {x: R + 6, y: yt(-1) + 4, 'class': 'setup-range-edge'}, ''));
        var price = smooth(EXAMPLE_PRICE.map(function (p, h) { return [x(h), yp(p)]; }));
        svg.appendChild(svgEl('path', {d: price + 'L' + x(23).toFixed(1) + ' ' + PB + 'L' + x(0).toFixed(1) + ' ' + PB + 'Z', 'class': 'setup-range-price-area'}));
        svg.appendChild(svgEl('path', {d: price, 'class': 'setup-range-price'}));
        svg.appendChild(svgEl('text', {x: R + 6, y: PT + 12}, a('range_key_price')));
        var indoor = svg.appendChild(svgEl('path', {d: '', 'class': 'setup-range-indoor'}));
        [0, 6, 12, 18].forEach(function (h) { svg.appendChild(svgEl('text', {x: x(h), y: H - 4, 'text-anchor': 'middle'}, (h < 10 ? '0' : '') + h + ':00')); });
        var drawn = null, frame = 0;
        function draw(values) {
            drawn = values;
            indoor.setAttribute('d', smooth(values.map(function (v, h) { return [x(h), yt(v)]; })));
        }
        var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        function show(id, band) {
            var num = String(band).replace('.', a('decimal'));
            top.textContent = '+' + num; bottom.textContent = '−' + num;
            var to = EXAMPLE_MOVE[id];
            if (frame) cancelAnimationFrame(frame);
            if (!drawn || still || !window.requestAnimationFrame) { draw(to); return; }
            var from = drawn.slice(), start = null, MS = 480;
            var ease = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
            function step(now) {
                if (start === null) start = now;
                var t = Math.min(1, (now - start) / MS), e = ease(t);
                draw(from.map(function (v, k) { return v + (to[k] - v) * e; }));
                frame = t < 1 ? requestAnimationFrame(step) : 0;
            }
            frame = requestAnimationFrame(step);
        }
        return {svg: svg, show: show};
    }
    function rangeName(id) { return a('range_' + id); }
    /** A stored range as setup shows it: a Custom range saved before Custom was removed shows as Balanced. */
    function rangeOf(id) { return id === 'custom' ? 'save_some' : id; }
    /** Choose the comfort range: the ranges side by side; the chosen one explained under them
     *  (an example day and what to expect). Saved (Repair) or kept for the new device (pairing).
     *  No Off: that is Smart mode Off, one step back. */
    function rangeText(id) {
        var st = ap.status, fact = st.ranges && st.ranges[id];
        if (!fact || !Number.isFinite(fact.band)) return rangeName(id);
        var target = st.target;
        var fmt = function (v) { return String(Number(v.toFixed(2))).replace('.', a('decimal')); };
        return (Number.isFinite(target) && target > 0
            ? fmt(target - fact.band) + '–' + fmt(target + fact.band) : '±' + fmt(fact.band)) + ' °C';
    }
    function rangeStep(next, from, example) {
        var editing = from === summary && options.mode === 'repair';
        var st = ap.status || {};
        var facts = st.ranges || {};
        var stored = rangeOf(ap.range || st.range);
        var current = RANGE_IDS.indexOf(stored) >= 0 ? stored : 'comfortable';
        clear(setupTitle(), a('range_intro'));
        heatingStep(a('range_title'), !example && from !== summary ? 2 : 0);
        var range = el('strong', '', 'ap-range-value');
        range.setAttribute('aria-live', 'polite');
        var pills = el('div', undefined, 'setup-segment setup-range-tabs');
        var panel = el('div', undefined, 'setup-range');
        var use = button('', function () {}, true);
        // The chart is made once, so it can move between the ranges.
        var chart = rangeChart();
        var legend = el('div', undefined, 'setup-range-legend');
        [['setup-range-key-indoor', 'range_key_indoor'], ['setup-range-key-band', 'range_key_band']].forEach(function (k) {
            var item = el('span'); item.append(el('span', undefined, 'setup-range-key ' + k[0]), document.createTextNode(a(k[1]))); legend.appendChild(item);
        });
        var details = el('div', undefined, 'setup-range-details');
        panel.append(range, el('p', a('range_example'), 'setup-range-caption'), chart.svg, legend, details);
        function show(id) {
            current = id;
            pills.querySelectorAll('button').forEach(function (b) { var selected = b.dataset.range === id;
                b.classList.toggle('is-on', selected); b.setAttribute('aria-pressed', String(selected)); });
            // A fresh block each time, so its fade-in runs on every switch.
            var fresh = el('div', undefined, 'setup-range-details');
            panel.replaceChild(fresh, details);
            details = fresh;
            var f = facts[id] || {};
            chart.show(id, f.band || 0.5);
            range.textContent = rangeText(id);
            var feel = el('div', undefined, 'setup-range-feel');
            feel.append(el('strong', a('range_feel_title')), el('p', a('range_feel_' + id)));
            details.append(feel);
            use.textContent = example ? t('back') : editing ? a('save_now', {name: a('row_range')}) : a('range_use', {name: rangeText(id)});
        }
        RANGE_IDS.forEach(function (id) {
            var pill = el('button', rangeName(id), 'setup-segment-option hy-nostyle');
            pill.type = 'button'; pill.dataset.range = id;
            pill.onclick = function (e) { e.preventDefault(); show(id); };
            pills.appendChild(pill);
        });
        use.onclick = function (e) {
            e.preventDefault();
            if (example) { next(); return; }
            if (!editing) {
                ap.range = current;
                if (from === summary) { ap.saved.range = current; st.range = current; }
                next(); return;
            }
            if (current === st.range) { next(); return; }
            busy(use, async function () {
                await emit('heating_range', {value: current});
                st.range = current; ap.range = current;
                summary(a('saved_range', {name: rangeText(current)}));
            });
        };
        shell.append(pills, panel);
        shell.appendChild(use);
        show(current);
        back(from);
    }
    /** Starting Autopilot: the comfort range, then the heating curve, then the pump's checklist. */
    function rangeThenCurve() { rangeStep(readings, steer); }
    function readings() {
        curveStep(function () {
            if (readHomey && (!validated || !selected.length)) { apIndoor(); return; }
            pumpStep();
        }, rangeThenCurve);
    }
    function signed(v) { return v > 0 ? '+' + v : String(v); }
    /** Who changes the curve offset (curve-advice.ts): Autopilot or the owner, told in the Timeline.
     *  The step reads the curve status afresh (`heating_curve_status`): grey rows while it does,
     *  then what the recommendation stands on, row by row, then the recommendation on a scale of
     *  offsets, then the choice. Only facts the status has are shown; with reduced motion all at
     *  once. Without enough history it says how many days are left. */
    var CURVE_WINDOW_DAYS = 14;
    var OFFSET_RANGE = [-10, 10];
    function curveStep(next, from) {
        var st = ap.status || {};
        var editing = from === summary && options.mode === 'repair';
        var choice = ap.curve || (st.curve && st.curve.choice) || 'self';
        var run = curveStep.run = {compact: from !== summary};
        var still = from !== summary || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        var known = st.curve && st.curve.recommend;
        clear(setupTitle(), a('curve_checking', {n: known ? known.days : CURVE_WINDOW_DAYS}));
        heatingStep(a(from === summary ? 'curve_title' : 'autopilot_uses'), from === summary ? 0 : 3);
        if (from !== summary) {
            var readingsList = el('div', undefined, 'hw-rows');
            var source = readHomey ? a('indoor_homey', {n: selected.length}) : a('indoor_pump');
            if (Number.isFinite(st.indoor) && !apIndoor.seen) source += ' · ' + st.indoor + ' °C';
            hwRow(readingsList, a('row_indoor'), source, apIndoor);
            if (active) shell.appendChild(el('p', a('indoor_bt50_note'), 'register-desc'));
            hwRow(readingsList, a('row_outdoor'), outdoorText(st), function () { outdoorPicker(readings); });
            var prices = el('div', undefined, 'hw-row');
            prices.append(el('strong', a('prices')), el('small', a(st.prices ? 'prices_dynamic' : 'prices_fixed')));
            readingsList.appendChild(prices);
            shell.append(readingsList, el('h3', a('curve_title'), 'setup-group-title'));
        }
        var head = el('p', a('curve_based_on'), 'cv-facts-h');
        var list = el('ul', undefined, 'setup-range-facts cv-facts');
        // Pairing has no history to read: nothing to wait for.
        var waiting = options.mode === 'pair' ? 0 : 4;
        for (var i = 0; i < waiting; i++) {
            var li = el('li', undefined, 'cv-wait'); li.setAttribute('aria-hidden', 'true');
            li.append(el('i', undefined, 'cv-skel is-label'), el('i', undefined, 'cv-skel'));
            list.appendChild(li);
        }
        shell.append(head, list);
        var go = button(editing ? a('save_now', {name: a('row_curve')}) : t('next'), function () {
            if (!editing) {
                ap.curve = choice;
                if (from === summary) ap.saved.curve = choice;
                next(); return;
            }
            var apply = async function () {
                await emit('heating_curve', {value: choice});
                ap.curve = choice;
                if (st.curve) st.curve.choice = choice;
                summary(a('saved_curve_choice', {choice: run.titles[choice]}));
            };
            if (choice !== 'auto') { busy(go, apply); return; }
            busy(go, async function () {
                var move = await emit('heating_curve_preview', {value: choice});
                if (!move) { await apply(); return; }
                confirmChange(a('row_curve'), a('saved_curve', {from: signed(move.from), to: signed(move.to)}),
                    function () { curveStep(next, from); }, apply);
            });
        }, true);
        go.disabled = true;
        shell.appendChild(go); back(from);
        emit('heating_curve_status').then(function (curve) {
            if (!go.isConnected) return null;
            if (curve && ap.status) ap.status.curve = curve;
            return curve;
        }, function (err) { if (go.isConnected) fail(err); return st.curve; }).then(function (curve) {
            if (go.isConnected && curveStep.run === run) curveReveal(curve || null, list, head, go, run, still, function (id) { choice = id; }, choice);
        });
    }
    function num(v, digits) { return Number(v).toFixed(digits).replace('.', a('decimal')); }
    function count(v) {
        try { return new Intl.NumberFormat(document.documentElement.lang || undefined).format(v); } catch (e) { return String(v); }
    }
    function offsetList(offsets) {
        var s = offsets.map(signed);
        return s.length < 2 ? s.join('') : s.slice(0, -1).join(', ') + ' ' + a('hw_and') + ' ' + s[s.length - 1];
    }
    function inDays(n) { return n === 1 ? a('curve_later_one') : a('curve_later', {n: n}); }
    /** A value counting from `spec.from` to `spec.to` over `ms`, written by `spec.fmt`; then `done`. */
    function countUp(node, spec, ms, done) {
        var start = null;
        var ease = function (t) { return 1 - Math.pow(1 - t, 3); };
        function step(now) {
            if (start === null) start = now;
            var t = Math.min(1, (now - start) / ms);
            node.textContent = spec.fmt(spec.from + (spec.to - spec.from) * ease(t));
            if (t < 1) requestAnimationFrame(step); else if (done) done();
        }
        requestAnimationFrame(step);
    }
    /** The curve step once the status is in: rows 150 ms apart, then the rest. */
    function curveReveal(curve, list, head, go, run, still, pick, choice) {
        var rec = run.rec = curve && curve.recommend;
        var wait = !rec && curve && curve.wait;
        var later = function (ms, fn) {
            if (still) { fn(); return; }
            setTimeout(function () { if (curveStep.run === run) fn(); }, ms);
        };
        var rows = [], intro, choices, fits = false, left = 0;
        if (rec) {
            var target = num(rec.target, 1) + ' °C';
            var to = signed(rec.to);
            fits = rec.to === rec.from;
            intro = a(fits ? 'curve_fits_intro' : rec.to > rec.from ? 'curve_low_intro' : 'curve_high_intro', {target: target});
            // Each value with how it counts up (from, to, as written) once its row is read.
            if (typeof rec.readings === 'number') rows.push([a('curve_fact_readings', {n: rec.days}), a('curve_fact_readings_value', {count: count(rec.readings)}), null, '',
                {from: 0, to: rec.readings, fmt: function (v) { return a('curve_fact_readings_value', {count: count(Math.round(v))}); }}]);
            if (typeof rec.heatLoss === 'number') rows.push([a('curve_fact_heatloss'), a('curve_fact_heatloss_value', {w: count(rec.heatLoss)}), null, '',
                {from: 0, to: rec.heatLoss, fmt: function (v) { return a('curve_fact_heatloss_value', {w: count(Math.round(v))}); }}]);
            rows.push([!rec.measured ? a('curve_fact_step_default') : rec.offsets ? a('curve_fact_step_at', {offsets: offsetList(rec.offsets)}) : a('curve_fact_step_measured'),
                a('curve_fact_step_value', {k: num(rec.stepK, 1)}), null, '',
                {from: 0, to: rec.stepK, fmt: function (v) { return a('curve_fact_step_value', {k: num(v, 1)}); }}]);
            var change = rec.needed !== rec.from;
            rows.push([!change ? a('curve_fact_hold', {target: target})
                : a(rec.supplyK > 0 ? 'curve_fact_need_up' : 'curve_fact_need_down', {target: target, k: num(Math.abs(rec.supplyK), 1)}),
                signed(rec.needed), null, '',
                change ? {from: rec.from, to: rec.needed, fmt: function (v) { return signed(Math.round(v)); }} : undefined]);
            choices = fits ? [
                {id: 'auto', title: a('curve_auto'), description: a('curve_fits_auto_desc')},
                {id: 'self', title: a('curve_self'), description: a('curve_fits_self_desc')},
            ] : [
                {id: 'auto', title: a('curve_set'), description: a('curve_set_desc', {to: to})},
                {id: 'self', title: a('curve_self'), description: a('curve_self_set_desc', {to: to})},
            ];
        } else {
            intro = a('curve_intro', {n: wait ? wait.needed : 7});
            if (wait) {
                left = Math.max(1, wait.needed - wait.days);
                var meter = el('span', undefined, 'cv-meter'); var fill = el('i');
                fill.style.width = Math.min(100, 100 * wait.days / wait.needed) + '%'; meter.appendChild(fill);
                rows.push([a('curve_fact_history'), a('curve_fact_history_value', {days: wait.days, needed: wait.needed}), meter]);
                rows.push([a('curve_fact_heatloss'), inDays(left), null, 'cv-later']);
                rows.push([a('curve_rec_label'), inDays(left), null, 'cv-later']);
            }
            choices = [
                {id: 'auto', title: a('curve_auto'), description: a('curve_auto_desc')},
                {id: 'self', title: a('curve_self'), description: wait
                    ? a(left === 1 ? 'curve_self_wait_desc_one' : 'curve_self_wait_desc', {n: left}) : a('curve_self_desc')},
            ];
        }
        view.querySelector('.pair-hero-sub').textContent = run.compact && !rec && !wait ? '' : intro;
        var waiting = Array.from(list.children);
        waiting.slice(rows.length).forEach(function (n) { n.remove(); });
        if (!rows.length) head.remove();
        // One row at a time: its label with a loader, then its value counting up, then a check.
        var ROW = 1220, LOAD = 380, COUNT = 1040;
        rows.forEach(function (r, k) {
            var li = waiting[k] || list.appendChild(el('li'));
            var value = el('b', still ? r[1] : '');
            var settle = function () {
                value.textContent = r[1];
                if (r[2]) li.appendChild(r[2]);
                if (!still && !r[3]) li.appendChild(el('span', '✓', 'cv-check'));
            };
            later(k * ROW, function () {
                li.className = (r[3] || '') + (still ? '' : ' cv-in');
                li.removeAttribute('aria-hidden');
                li.replaceChildren(el('span', r[0]), value);
                if (still) { settle(); return; }
                value.appendChild(el('i', undefined, 'cv-spin'));
                later(LOAD, function () {
                    if (!r[4]) { settle(); return; }
                    countUp(value, r[4], COUNT, settle);
                });
            });
        });
        var at = rows.length ? (rows.length - 1) * ROW + LOAD + COUNT + 200 : 0;
        var box = rec ? curveBox(rec, fits, still) : null;
        if (box) {
            later(at, function () { list.after(box.node); box.slide(); });
            at += fits ? 300 : 1000;
        }
        // The titles as shown, for Repair's review of what was saved.
        run.titles = {}; choices.forEach(function (c) { run.titles[c.id] = c.title; });
        var radiosBox = radios('ap-curve', choices, choice, function (v) {
            pick(v);
            if (run.compact) ap.curve = v;
        });
        var note = wait ? el('p', a(left === 1 ? 'curve_wait_note_one' : 'curve_wait_note', {n: left}), 'cv-note cv-wait-note') : null;
        later(at, function () {
            if (!still) radiosBox.classList.add('cv-in');
            if (note) { if (!still) note.classList.add('cv-in'); go.before(note); }
            go.before(radiosBox);
            go.disabled = false;
        });
    }
    /** The recommendation and its scale of offsets: now, the offsets the step was measured at,
     *  the offset needed (unrounded) and the one recommended, which slides there from now. */
    function curveBox(rec, fits, still) {
        var node = el('section', undefined, 'cv-rec' + (still ? '' : ' cv-in'));
        node.appendChild(el('div', a(fits ? 'curve_rec_label_fits' : 'curve_rec_label'), 'cv-rec-label'));
        var value = el('div', undefined, 'cv-rec-value');
        if (fits) value.append(el('span', signed(rec.to), 'to'), el('span', a('curve_no_change'), 'same'));
        var toEl = el('span', signed(rec.to), 'to');
        if (!fits) value.append(el('span', signed(rec.from), 'from'), el('span', '→', 'arr'), toEl);
        node.appendChild(value);
        var offsets = rec.measured && rec.offsets ? rec.offsets : null;
        var needAt = rec.from + rec.supplyK / rec.stepK;
        // The pump's whole range (menu 1.1.1: −10 to +10), so where the curve sits reads at a glance.
        var lo = OFFSET_RANGE[0], hi = OFFSET_RANGE[1];
        var X0 = 70, X1 = 342;
        var x = function (v) { return X0 + (v - lo) * (X1 - X0) / (hi - lo); };
        var supplyRow = false;
        var svg = svgEl('svg', {viewBox: '0 18 364 ' + (supplyRow ? 86 : 66), 'class': 'cv-chart', role: 'img',
            'aria-label': a('curve_aria', {from: signed(rec.from), need: signed(rec.needed), to: signed(rec.to)})});
        if (offsets) {
            var r0 = Math.max(X0 - 10, x(offsets[0]) - 14), r1 = Math.min(X1 + 14, x(offsets[offsets.length - 1]) + 14);
            svg.appendChild(svgEl('rect', {x: r0, y: 26, width: r1 - r0, height: 40, rx: 9, 'class': 'cv-measured'}));
        }
        svg.appendChild(svgEl('line', {x1: X0, y1: 46, x2: X1 + 8, y2: 46, 'class': 'cv-axis'}));
        var spacing = (X1 - X0) / (hi - lo);
        for (var k = lo; k <= hi; k++) {
            var strong = k === rec.to || (!fits && k === rec.from);
            svg.appendChild(svgEl('line', {x1: x(k), y1: 42, x2: x(k), y2: 50, 'class': 'cv-tick'}));
            // Every fifth offset, and now and the recommendation; a label next to theirs would collide.
            var nearStrong = !strong && (Math.abs(k - rec.to) < 2 || (!fits && Math.abs(k - rec.from) < 2));
            if (strong || (k % 5 === 0 && !nearStrong))
                svg.appendChild(svgEl('text', {x: x(k), y: 78, 'text-anchor': 'middle', 'class': strong ? 'is-strong' : 'is-soft'}, signed(k)));
            if (supplyRow && (spacing >= 34 || k === rec.from || k === rec.to))
                svg.appendChild(svgEl('text', {x: x(k), y: 97, 'text-anchor': 'middle', 'class': 'is-dim'},
                    k === rec.from ? a('curve_scale_now') : (k > rec.from ? '+' : '−') + num(Math.abs((k - rec.from) * rec.stepK), 1)));
        }
        svg.appendChild(svgEl('text', {x: 0, y: 78, 'class': 'is-dim'}, a('curve_scale_offset')));
        if (supplyRow) svg.appendChild(svgEl('text', {x: 0, y: 97, 'class': 'is-dim'}, a('curve_scale_supply')));
        var dir = rec.to > rec.from ? 1 : -1;
        if (!fits) {
            var a0 = x(rec.from) + 10 * dir, a1 = x(rec.to) - 14 * dir;
            svg.appendChild(svgEl('path', {d: 'M' + a0 + ' 46 H' + a1, 'class': 'cv-arrow'}));
            svg.appendChild(svgEl('path', {d: 'M' + (a1 - 6 * dir) + ' 41 L' + (a1 + dir) + ' 46 L' + (a1 - 6 * dir) + ' 51', 'class': 'cv-arrow'}));
            var steps = Math.abs(rec.to - rec.from);
            svg.appendChild(svgEl('text', {x: (a0 + a1) / 2, y: 37, 'text-anchor': 'middle', 'class': 'is-soft'},
                steps === 1 ? a('curve_step_one') : a('curve_steps', {n: steps})));
            svg.appendChild(svgEl('circle', {cx: x(rec.from), cy: 46, r: 6, 'class': 'cv-now'}));
        }
        var needX = Math.max(X0 - 8, Math.min(X1 + 8, x(needAt)));
        svg.appendChild(svgEl('rect', {x: needX - 1.5, y: 32, width: 3, height: 28, rx: 1.5, 'class': 'cv-need'}));
        // At rest where it belongs; the slide only moves it in from now.
        var dot = svg.appendChild(svgEl('circle', {cx: x(rec.to), cy: 46, r: 7.5, 'class': 'cv-dot'}));
        if (!fits && !still) dot.style.transform = 'translateX(' + (x(rec.from) - x(rec.to)) + 'px)';
        node.appendChild(svg);
        var legend = el('ul', undefined, 'cv-legend');
        var key = function (cls, text) { var item = el('li'); item.append(el('i', undefined, 'k ' + cls), document.createTextNode(text)); legend.appendChild(item); };
        if (fits) key('k-rec', a('curve_key_now'));
        else key('k-now', a(offsets && offsets.indexOf(rec.from) >= 0 ? 'curve_key_now' : 'curve_key_now_estimated'));
        if (offsets) key('k-meas', a('curve_key_measured'));
        key('k-need', a('curve_key_needed'));
        if (!fits) key('k-rec', a('curve_key_recommended'));
        node.appendChild(legend);
        /** The dot slides from now to the recommendation once the block has faded in (CSS, 500 ms). */
        function slide() {
            if (fits || still) return;
            // Its starting place must be drawn once, or there is nothing to move from.
            void dot.getBoundingClientRect();
            // The big number steps up with the dot: +3, +4 … +7.
            toEl.textContent = signed(rec.from);
            setTimeout(function () {
                dot.classList.add('is-sliding'); dot.style.transform = '';
                countUp(toEl, {from: rec.from, to: rec.to, fmt: function (v) { return signed(Math.round(v)); }}, 1600);
            }, 150);
        }
        return {node: node, slide: slide};
    }
    function outdoorText(st) {
        if (!st.outdoorSensor) return a('outdoor_forecast');
        return (st.outdoorName || a('sensor')) + ' · ' + (Number.isFinite(st.outdoor) ? st.outdoor + ' °C' : a('no_reading'));
    }
    /** What the pump needs for this combination of indoor source and Smart mode. */
    function pumpStep() {
        var st = ap.status;
        var runs = apMode();
        var live = st.mode === 'autopilot' && st.verified;
        var verifyBt1 = ap.choice === 'autopilot' && !live;
        var leaving = live && !runs;
        clear(t('heating'), leaving ? a(ap.choice === 'spa' ? 'choose_spa_desc' : 'choose_off_desc_heating')
            : verifyBt1 ? '' : a('pump_intro'));
        heatingStep(leaving ? a('hand_back') : t('setup_pump'), verifyBt1 ? 4 : 0);
        if (verifyBt1) {
            var plan = el('div', undefined, 'hw-rows');
            if (zoneLabel() || st.target > 0) {
                var target = [zoneLabel(), st.target > 0 ? st.target + ' °C' : ''].filter(Boolean).join(' · ');
                var thermostat = el('div', undefined, 'hw-row');
                thermostat.append(el('strong', a('ctl_thermostat')), el('span', target));
                plan.appendChild(thermostat);
            }
            hwRow(plan, a('row_range'), rangeText(ap.range || rangeOf(st.range) || 'comfortable'), rangeThenCurve);
            hwRow(plan, a('row_curve'), a(ap.curve === 'auto' ? 'curve_auto' : 'curve_self'), readings);
            shell.appendChild(plan);
            if (st.spaOn) shell.appendChild(el('p', a('spa_note'), 'hw-note'));
            if (options.mode === 'pair') shell.appendChild(el('p', a('pair_check'), 'register-desc'));
        }
        if (leaving) {
            var change = el('div', undefined, 'hw-rows');
            var planner = el('div', undefined, 'hw-row');
            planner.append(el('strong', a('row_smart')), el('span', apBadge({mode: ap.choice})));
            change.appendChild(planner);
            shell.append(change, el('p', a('return_reminder'), 'hw-note'));
        }
        var onPump = el('ul', undefined, 'setup-checklist');
        if (indoorPending()) {
            onPump.appendChild(checkRow(null, t('enable_title'), t('enable_detail')));
            onPump.appendChild(checkRow(null, t('zone_title'), t('zone_detail')));
            onPump.appendChild(checkRow(null, t('control_title'), t('control_detail')));
        }
        var roomOk = st.roomControl === null || st.roomControl === undefined ? null : st.roomControl === 0;
        if (runs) onPump.appendChild(checkRow(roomOk, a('room_control'),
            a(roomOk === false ? 'room_control_on' : roomOk ? 'room_control_off' : 'room_control_unknown')));
        else if (!leaving) onPump.appendChild(checkRow(null, a('room_control'), a('room_control_optional')));
        if (runs) {
            onPump.appendChild(checkRow(live ? true : null, a('bt1'), a('bt1_detail')));
        }
        var group = el('section', undefined, 'setup-task-group');
        if (verifyBt1) shell.append(el('h3', t('on_pump'), 'setup-group-title'), onPump);
        else if (onPump.childElementCount) { group.append(el('h3', t('on_pump')), onPump); shell.appendChild(group); }
        var blocked = runs && !roomOk;
        if (blocked) {
            var retry = button(a('retry_check'), function () {
                busy(retry, async function () { ap.status = await smartStatus(); pumpStep(); });
            }, true);
            shell.appendChild(retry);
        }
        var needsPump = indoorPending() || verifyBt1 || leaving;
        var confirm;
        if (needsPump) {
            confirm = document.createElement('input'); confirm.type = 'checkbox';
            var label = el('label', undefined, 'setup-option'); label.append(confirm, el('span', a(verifyBt1 ? 'verify_confirm' : leaving && !indoorPending() ? 'bt1_off' : 'pump_confirm')));
            shell.appendChild(label);
            if (indoorPending()) shell.appendChild(el('p', t('feed_short'), 'setup-feed-summary'));
        }
        var labelText = verifyBt1 ? a(options.mode === 'pair' ? 'check_pump' : 'start_live') :
            leaving ? a('stop_live') : needsPump ? t('verify') : t('save_section');
        var go = button(labelText, function () { busy(go, async function () {
            if (blocked || (confirm && !confirm.checked)) return;
            if (runs || leaving) {
                var fresh = await smartStatus();
                if ((runs && fresh.roomControl !== 0) || fresh.mode !== st.mode || fresh.verified !== st.verified) {
                    ap.status = fresh;
                    if (fresh.mode !== st.mode || fresh.verified !== st.verified) summary(); else pumpStep();
                    return;
                }
                st = fresh;
            }
            try { await applySetup(); } catch (err) {
                if (!verifyBt1 && !leaving) throw err;
                interrupted(err);
            }
        }); }, true);
        async function applySetup() {
            var results = [];
            // Autopilot's indoor temperature: Homey sensors read only, or the pump's own sensor.
            if (runs && options.mode === 'repair') {
                if (readHomey) {
                    if (!config || config.state !== 'read' || JSON.stringify(config.sensors) !== JSON.stringify(selected))
                        await emit('read_indoor', {sensors: selected.slice()});
                    active = false; config = {sensors: selected.slice(), state: 'read'};
                }
                else if (config && (config.state === 'read' || config.state === 'active')) { await emit('stop_reading_indoor'); config = null; active = false; }
            }
            // No writes from browsing the example, changing planners or leaving setup.
            if (verifyBt1) {
                if (ap.range && (options.mode === 'pair' || st.range !== ap.range))
                    await emit('heating_range', {value: ap.range});
                if (ap.curve && (options.mode === 'pair' || !st.curve || st.curve.choice !== ap.curve))
                    await emit('heating_curve', {value: ap.curve});
            }
            if (indoorPending()) {
                var indoor = await emit('activate_indoor', draft());
                active = true; config.state = 'active'; validated = false;
                results.push([indoor.measured + ' °C', t('success_received')]);
            }
            if (verifyBt1) {
                var checked = await emit('activate_autopilot');
                if (checked && Number.isFinite(checked.fed)) results.push([checked.fed + ' °C', a('outdoor') + ' · BT1']);
                // Pairing: verified on the pump now, saved on the new Heating device when it is added.
                if (options.mode === 'pair') { ap.saved = ap.saved || {}; ap.saved.mode = 'autopilot'; ap.saved.verified = true; }
            } else if (ap.choice !== st.mode) {
                await emit('smart_choose', {value: ap.choice});
            }
            ap.status = await smartStatus();
            if (ap.status.mode !== ap.choice || (verifyBt1 && !ap.status.verified)) throw new Error(a('unknown'));
            if (verifyBt1 && indoorReading(ap.status)) results.push(indoorReading(ap.status));
            ap.picked = false;
            finished(results, leaving, verifyBt1);
        }
        function sync() { go.disabled = blocked || !!(confirm && !confirm.checked); }
        if (confirm) confirm.onchange = sync;
        sync();
        shell.appendChild(go); back(verifyBt1 ? readings : runs ? apIndoor : leaving && !active && !readHomey ? steer : temperature);
    }
    function interrupted(err) {
        clear(t('heating'), a('unknown'));
        heatingStep(a('retry_check'));
        fail(err);
        var retry = button(a('retry_check'), function () {
            busy(retry, async function () {
                var st = await smartStatus();
                ap.status = st;
                var list = el('div', undefined, 'hw-rows');
                function fact(key, value) {
                    var item = el('div', undefined, 'hw-row');
                    item.append(el('strong', a(key)), el('span', value)); list.appendChild(item);
                }
                fact('row_smart', apBadge(st));
                if (st.range && RANGE_IDS.includes(rangeOf(st.range))) fact('row_range', rangeText(rangeOf(st.range)));
                if (st.curve) fact('row_curve', a(st.curve.choice === 'auto' ? 'curve_auto' : 'curve_self'));
                var complete = st.mode === ap.choice && (!apMode() || st.verified);
                clear(t('heating'), complete ? '' : a('pump_intro'));
                shell.appendChild(list);
                if (apMode() && !complete) shell.appendChild(el('p', a('return_reminder'), 'hw-note'));
                shell.appendChild(button(complete ? a('done') : t('setup_pump'), complete ? summary : pumpStep, true));
                back(hub);
            });
        }, true);
        shell.appendChild(retry); back(hub);
    }
    function finished(results, leftAutopilot, started) {
        clear(t('heating'), '');
        var success = el('section', undefined, 'setup-success'); success.setAttribute('role', 'status');
        var check = el('div', '✓', 'setup-success-check'); check.setAttribute('aria-hidden', 'true');
        success.append(check, el('h2', started ? a(options.mode === 'pair' ? 'when_added' : 'success_title') : a('saved_setup')));
        results.forEach(function (r) {
            var reading = el('div', undefined, 'setup-success-reading');
            reading.append(el('strong', r[0]), el('span', r[1])); success.appendChild(reading);
        });
        if (started && options.mode === 'repair') {
            success.append(el('p', a('exp_learning') + ' · ' + a('exp_learning_sub')),
                el('p', a('exp_follow', {widget: a('exp_widget')})), smallAction(a('exp_title'), expect));
        }
        if (leftAutopilot) success.appendChild(el('p', a('row_smart') + ' · ' + apBadge(ap.status)));
        shell.appendChild(success);
        shell.appendChild(button(t('next'), summary, true));
    }
    /** Later visits: every step with what it is set to and a way to change it. */
    function summary(receipt) {
        var st = ap.status || {};
        ap.choice = st.mode;
        ap.picked = false;
        clear(t('heating'), '');
        heatingStep(st.mode === 'autopilot' && options.mode === 'repair' ? a('is_on') : a('summary_intro'));
        if (typeof receipt === 'string') savedNote(receipt);
        if (st.mode === 'autopilot' && st.status) {
            var box = el('section', undefined, 'setup-temperature-summary');
            box.appendChild(el('p', st.status)); shell.appendChild(box);
        }
        // Two groups: the heating's own steps, then Autopilot's, shown only while it runs (its
        // answers are kept when it is off).
        var runsNow = st.mode === 'autopilot';
        // Hot water on Smart price adaption picks the same cheap hours without telling heating's plan.
        if (runsNow && st.hotwaterSpa) shell.appendChild(el('p', a('hw_spa_hint'), 'setup-segment-note'));
        var heatingList = el('ul', undefined, 'setup-checklist ap-settings');
        var autopilotList = el('ul', undefined, 'setup-checklist ap-settings');
        var list = heatingList;
        function row(title, value, go) {
            list.appendChild(checkRow(true, title, value, smallAction(a('change'), go)));
        }
        if (heating.zones) row(a('row_zone'), zoneLabel() || '—', zones);
        row(a('row_smart'), apBadge(st), steer);
        if (runsNow) row(a('row_indoor'), readHomey || active ? a('indoor_homey', {n: selected.length}) : a('indoor_pump'), apIndoor);
        else row(a('row_indoor'), useHomey ? a('indoor_homey', {n: selected.length}) : a('indoor_pump'), temperature);
        list = autopilotList;
        if (runsNow) {
            var range = rangeOf(ap.range || st.range);
            row(a('row_range'), RANGE_IDS.indexOf(range) >= 0 ? rangeText(range) : '—',
                function () { rangeStep(summary, summary); });
        }
        if (runsNow) {
            var curve = st.curve || {choice: 'self'};
            var choice = ap.curve || curve.choice;
            var text = a(choice === 'auto' ? 'curve_auto' : 'curve_self');
            // Autopilot's change, while it is still the offset in force (a later change supersedes it).
            var adjusted = curve.adjusted && (curve.offset === null || curve.offset === undefined || curve.offset === curve.adjusted.to) ? curve.adjusted : null;
            if (adjusted) text += ' · ' + a('curve_adjusted_row', {from: signed(adjusted.from), to: signed(adjusted.to)});
            else if (curve.advice && curve.advice.to !== undefined && curve.offset !== null)
                text += ' · ' + a('curve_advice_row', {from: signed(curve.offset), to: signed(curve.advice.to)});
            var undo = adjusted ? smallAction(a('curve_undo'), function () {
                confirmChange(a('curve_undo'), a('saved_curve', {from: signed(adjusted.to), to: signed(adjusted.from)}), summary, async function () {
                    st.curve = await emit('heating_curve_undo'); ap.curve = 'self';
                    summary(a('saved_curve_choice', {choice: a('curve_self')}));
                });
            }) : null;
            var curveRow = checkRow(true, a('row_curve'), text, smallAction(a('change'), function () {
                curveStep(function () { summary(); }, summary);
            }));
            if (undo) curveRow.lastChild.appendChild(undo);
            list.appendChild(curveRow);
        }
        if (runsNow)
            row(a('row_outdoor'), outdoorText(st),
                function () { outdoorPicker(summary); });
        // Home settings: what every device that uses Autopilot shares. Solar, where there is a meter.
        var homeList = el('ul', undefined, 'setup-checklist ap-settings');
        shell.append(el('h3', a('group_heating'), 'setup-group-title'), heatingList);
        if (runsNow) shell.append(el('h3', a('group_autopilot'), 'setup-group-title'), autopilotList);
        if (runsNow) solarScan().then(function () {
            if (!autopilotList.isConnected || !solarFound()) return;
            autopilotList.after(el('h3', a('group_home'), 'setup-group-title'), homeList);
            sharedTag(homeList.appendChild(checkRow(true, a('hw_row_solar'), solarText(), smallAction(a('change'), function () {
                solarScreen(summary, function (go, solar) { busy(go, async function () {
                    await emit('solar_save', solar); solarDraft.solar = solar; solarDraft.dirty = false;
                    summary(options.mode === 'repair' ? a('hw_row_solar') : '');
                }); });
            }))));
        });
        if (runsNow && options.mode === 'repair' && (st.target > 0 || Number.isFinite(st.indoor))) {
            var values = el('div', undefined, 'hw-rows');
            if (st.target > 0) values.appendChild(readingRow(a('ctl_thermostat'), st.target));
            if (Number.isFinite(st.indoor)) values.appendChild(readingRow(a('indoor'), st.indoor));
            if (Number.isFinite(st.outdoor)) values.appendChild(readingRow(a('outdoor'), st.outdoor));
            shell.appendChild(values);
        }
        if (runsNow && options.mode === 'repair') shell.appendChild(smallAction(a('exp_title'), expect));
        shell.appendChild(finishButton(heating));
        back(hub);
    }
    // ---- Smart mode (pairing and Repair, a step of its function's setup): choose, then for
    // Autopilot heating the checklist and Verify. Comfort range and Away are capabilities on the device, not steps here.
    // One Smart mode state per function: pairing sets up heating and hot water in one session.
    var aps = {};
    var ap = {status: null, choice: 'off'};
    function useAp(role) {
        ap = aps[role] = aps[role] || {status: null, choice: 'off', role: role};
        return ap;
    }
    async function smartStatus() {
        var state = ap;
        var st = await emit('smart_status', {role: state.role});
        if (!st) throw new Error(t('request_timeout'));
        if (options.mode === 'pair' && state.saved) {
            st = Object.assign({}, st);
            if (state.saved.mode) st.mode = state.saved.mode;
            if (state.saved.verified) st.verified = true;
            if (state.saved.household) st.household = state.saved.household;
            if (state.saved.comfort) st.comfort = state.saved.comfort;
            if (state.saved.legionella) st.legionella = state.saved.legionella;
        }
        return st;
    }
    // A previous test installation can be identified, never selected or silently promoted to live.
    function smartPicker(st) {
        var choices = [];
        if (st.autopilot !== false) choices.push({id: 'autopilot', title: a('choose_on'),
            description: a('choose_on_desc_' + st.role), badge: a('experimental')});
        if (st.spa) choices.push({id: 'spa', title: a('choose_spa'), description: a('choose_spa_desc')});
        choices.push({id: 'off', title: a('choose_off'), description: a('choose_off_desc_' + st.role)});
        return radios('smart-choice', choices, ap.choice, function (v) {
            ap.choice = v; ap.picked = true;
            if (st.role === 'heating') {
                var next = shell.querySelector('[data-planner]');
                if (next) { next.disabled = false; next.textContent = plannerAction(st); }
            }
        });
    }
    function plannerAction(st) {
        return apMode() && st.mode !== 'autopilot' ? a('choose_comfort') : t('next');
    }
    /** Smart mode is a step of its function's setup, so its pages carry that setup's name. */
    function setupTitle() {
        var fn = ap.role || options.role;
        return t({heating: 'heating', hotwater: 'hotwater', pool: 'pool', cooling: 'cooling'}[fn] || 'title');
    }
    /** The indoor temperature now and the thermostat Autopilot steers it to, for the success screen. */
    function indoorReading(st) {
        if (!st || typeof st.indoor !== 'number') return null;
        return [st.indoor + ' °C', typeof st.target === 'number' ? a('success_indoor', {target: st.target}) : a('success_indoor_now')];
    }
    function apMode() { return ap.choice === 'autopilot'; }
    function a(key, tokens) {
        var text = Homey.__('pair.setup.smart.' + key);
        Object.keys(tokens || {}).forEach(function (k) { text = text.split('__' + k + '__').join(tokens[k]); });
        return text;
    }
    function apBadge(status) {
        if (status.mode === 'autopilot') return a('choose_on');
        if (status.mode === 'test') return a('choose_on') + ' · ' + a('mode_simulated');
        return a(status.mode === 'spa' ? 'badge_spa' : 'badge_off');
    }
    // autopilot-mark:start (as in every widget page)
    var AP_MARK_N = 0;
    /** Autopilot's mark, `size` px; `lead` puts space after it, before a heading's words. */
    function apMark(size, lead) {
      var id = 'ap-mark-g' + (AP_MARK_N++);
      var s = document.createElement('span');
      s.className = 'ap-mark' + (lead ? ' lead' : '');
      s.style.setProperty('--s', size + 'px');
      s.setAttribute('aria-hidden', 'true');
      s.innerHTML = '<span class="ring"></span><svg viewBox="0 0 24 24"><defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1">'
        + '<stop offset="0" stop-color="#4f8cff"/><stop offset=".55" stop-color="#8b5cf6"/><stop offset="1" stop-color="#ec4899"/></linearGradient></defs>'
        + '<path d="M12 1Q13.4 10.6 23 12Q13.4 13.4 12 23Q10.6 13.4 1 12Q10.6 10.6 12 1Z" fill="url(#' + id + ')"/></svg>';
      return s;
    }
    // autopilot-mark:end
    function radios(name, values, current, onchange) {
        var box = el('div', undefined, 'setup-choices');
        values.forEach(function (v) {
            var card = el('label', undefined, 'setup-source-card setup-choice' + (v.id === current ? ' is-selected' : ''));
            var input = document.createElement('input'); input.type = 'radio'; input.name = name; input.value = v.id;
            input.checked = v.id === current;
            if (v.disabled) { input.disabled = true; card.classList.add('is-disabled'); }
            input.onchange = function () {
                box.querySelectorAll('.setup-choice').forEach(function (c) { c.classList.remove('is-selected'); });
                card.classList.add('is-selected'); onchange(v.id);
            };
            var copy = el('span', undefined, 'setup-source-copy');
            var title = el('span', v.title, 'setup-source-title');
            // Autopilot meets the owner here first: its mark beside its name.
            if (v.id === 'autopilot') title.insertBefore(apMark(22, true), title.firstChild);
            if (v.badge) title.appendChild(el('span', v.badge, 'setup-soon'));
            copy.appendChild(title);
            if (v.description) copy.appendChild(el('span', v.description, 'setup-source-description'));
            card.append(input, copy); box.appendChild(card);
        });
        return box;
    }
    function checkRow(ok, title, detail, action) {
        var row = el('li', undefined, 'setup-check ' + (ok === true ? 'is-ok' : ok === false ? 'is-blocking' : 'is-info'));
        row.appendChild(el('span', ok === true ? '✓' : ok === false ? '!' : '·', 'setup-check-mark'));
        var copy = el('div'); copy.appendChild(el('strong', title));
        if (detail) copy.appendChild(el('p', detail));
        if (action) {
            action.setAttribute('aria-label', action.textContent + ' · ' + title);
            copy.appendChild(action);
        }
        row.appendChild(copy); return row;
    }
    async function smart() {
        clear(setupTitle(), a('intro'));
        var loading = el('p', t('checking')); shell.appendChild(loading); back(hub);
        try {
            var status = await smartStatus();
            if (!loading.isConnected) return;
            ap.status = status;
        } catch (err) { if (loading.isConnected) { loading.remove(); fail(err); } return; }
        loading.remove();
        var st = ap.status;
        var heating = st.role === 'heating';
        var live = heating && st.mode === 'autopilot' && st.verified;
        if (!ap.picked) ap.choice = st.mode;
        if (live) {
            var box = el('section', undefined, 'setup-temperature-summary');
            box.append(el('h3', a('is_on')), el('p', st.status || ''));
            shell.appendChild(box);
            shell.appendChild(button(a('change_outdoor'), function () { outdoorPicker(smart); }));
        }
        shell.appendChild(smartPicker(st));
        if (heating && st.spaOn) shell.appendChild(el('p', a('spa_note'), 'register-desc'));
        var next = button(t('next'), function () {
            if (ap.choice === 'test' || (ap.choice === st.mode && (ap.choice !== 'autopilot' || !heating || live))) { hub(); return; }
            if (heating && apMode()) { checklist(); return; }
            busy(next, async function () {
                await emit('smart_choose', {value: ap.choice});
                ap.picked = false;
                done(a('saved'), live ? a('return_reminder') : '');
            });
        }, true);
        shell.appendChild(next);
    }
    // ---- Hot water setup (pairing and Repair): Smart mode; for Autopilot then the tank, the
    // household and comfort, numbered, and a Review that turns it on. Settings with a good default
    // (legionella, solar) are not asked: Review shows them with Change. Later visits open on a
    // summary. The answers wait in `ap.hw` until Turn on Autopilot saves them; once Autopilot runs,
    // a change from the summary saves at once. The tank is saved with the section (Save changes),
    // and goes with Turn on Autopilot too, which needs it.
    // Pairing has no device to ask: the same list as HOTWATER_COMFORTS (hotwater-comfort.ts).
    var HW_COMFORTS = ['comfortable', 'save_some', 'save_most'];
    var LEGIONELLA_MIN = 55, LEGIONELLA_MAX = 70, LEGIONELLA_RECOMMENDED = 65;
    function hwSection() { return sections.filter(function (s) { return s.role === 'hotwater' && s.content; })[0] || null; }
    function hwSelect() { var s = hwSection(); return s && s.content.querySelector('select'); }
    function hwRuns() { return ap.status && ap.status.mode === 'autopilot'; }
    /** A tank Autopilot can plan with: picked, and a custom size in range. */
    function hwTankPicked() {
        var select = hwSelect();
        if (!select) return !!(ap.status && ap.status.tank);
        return select.value !== 'none' && !hwSection().content.querySelector('input:invalid');
    }
    function hwTankText() {
        var select = hwSelect();
        if (!select) return null;
        if (select.value === 'none') return a('hw_tank_not_set');
        if (select.value === 'custom') return hwSection().content.querySelector('.tank-litres').value + ' L';
        return select.options[select.selectedIndex].textContent;
    }
    function hwTankChoice() {
        var select = hwSelect();
        if (!select) return undefined;
        return {tankId: select.value, litres: Number(hwSection().content.querySelector('.tank-litres').value) || null};
    }
    /** What the setup offers before it saves anything: the stored answers, else the defaults. */
    function hwDraft() {
        if (ap.hw) return ap.hw;
        var st = ap.status || {};
        var h = st.household;
        ap.hw = {
            household: {people: h ? h.people : 2, morningHour: h ? h.morningHour : 7, freeDay: h ? h.freeDay : 'evening',
                workShower: h && h.workShower ? h.workShower : 'both', busyEvenings: h && h.busyEvenings ? h.busyEvenings.slice() : []},
            fresh: !h,
            // A first run starts on Balanced.
            comfort: HW_COMFORTS.indexOf(st.comfort) >= 0 ? st.comfort : 'save_some',
            legionella: st.legionella || {choice: 'recommended', c: LEGIONELLA_RECOMMENDED},
            learned: null
        };
        return ap.hw;
    }
    function hwSteps() { return hwSection() ? ['smart', 'tank', 'household', 'comfort', 'review'] : ['smart', 'household', 'comfort', 'review']; }
    /** A hot water screen: its own heading in the hero, and on the Autopilot path its step. */
    function hwScreen(title, lead, step) {
        clear(setupTitle(), lead);
        var hero = view.querySelector('.pair-hero');
        view.querySelector('.pair-hero-title').textContent = title;
        hero.classList.add('setup-source-hero');
        if (step) hwStep(step);
    }
    /** "Step n of N" with a bar per step, above the heading: only on the Autopilot path. */
    function hwStep(step) {
        var all = hwSteps();
        progress(all, all.indexOf(step) + 1);
    }
    function progress(all, n) {
        stepsBar.replaceChildren();
        all.forEach(function (s, k) { stepsBar.appendChild(el('i', undefined, k < n ? 'is-on' : '')); });
        stepsBar.appendChild(el('span', a('hw_step', {n: n, total: all.length})));
        stepsBar.hidden = false;
    }
    var hwCurrent = null;
    async function hwOpen(section) {
        hwCurrent = section;
        useAp('hotwater');
        hwScreen(a('row_smart'), '');
        var loading = el('p', t('checking')); shell.appendChild(loading); back(hub);
        try {
            var status = await smartStatus();
            if (!loading.isConnected) return;
            ap.status = status;
        } catch (err) { if (loading.isConnected) { loading.remove(); fail(err); } return; }
        loading.remove();
        if (!ap.picked) ap.choice = ap.status.mode;
        var hw = hwDraft();
        // What Autopilot learned of the household (Repair): a household never answered starts from it.
        if (options.mode !== 'pair' && hw.learned === null) {
            hw.learned = false;
            emit('hotwater_learned', {}).then(function (l) {
                hw.learned = l || false;
                if (!l || !hw.fresh) return;
                if (l.work) { hw.household.morningHour = l.work.morningHour; hw.household.workShower = l.work.workShower; }
                if (l.busy) hw.household.busyEvenings = l.busy.days.slice();
                if (l.free) hw.household.freeDay = l.free.freeDay;
            }).catch(function () {});
        }
        if (hwRuns() || (ready[section.id] && options.mode === 'pair')) hwSummary(); else hwSmart();
    }
    /** Smart mode: Autopilot, Smart Price Adaption where the pump has it, or Off. */
    function hwSmart(from) {
        var st = ap.status;
        hwScreen(a('row_smart'), a('hw_smart_lead'));
        var choices = [{id: 'autopilot', title: a('choose_on'), description: a('choose_on_desc_hotwater')}];
        if (st.spa) choices.push({id: 'spa', title: a('choose_spa'), description: a('choose_spa_desc')});
        choices.push({id: 'off', title: a('choose_off'), description: a('choose_off_desc_hotwater')});
        var go = button('', function () {
            if (ap.choice === 'autopilot') {
                if (hwRuns()) hwSummary(); else if (hwSection()) hwTank(); else hwHousehold();
                return;
            }
            if (ap.choice === st.mode) { ap.picked = false; hwSummary(); return; }
            async function change() {
                var was = st.mode;
                await emit('smart_choose', {value: ap.choice});
                ap.status = await smartStatus(); ap.picked = false;
                hwSummary(was === 'autopilot' ? a('hw_note_back') : '');
            }
            if (hwRuns() && options.mode === 'repair')
                confirmChange(a('stop_live'), a(ap.choice === 'spa' ? 'choose_spa_desc' : 'choose_off_desc_hotwater'),
                    function () { hwSmart(from); }, change);
            else busy(go, change);
        }, true);
        function sync() {
            var starting = ap.choice === 'autopilot' && !hwRuns();
            if (starting) hwStep('smart'); else stepsBar.hidden = true;
            go.textContent = starting ? t('next') : ap.choice === 'autopilot' ? a('done') :
                hwRuns() && options.mode === 'repair' ? t('review_changes') : a('save');
        }
        shell.appendChild(radios('smart-choice', choices, ap.choice, function (v) { ap.choice = v; ap.picked = true; sync(); }));
        shell.appendChild(smallAction(a('compare_link'), function () { hwCompare(function () { hwSmart(from); }); }));
        shell.appendChild(go);
        sync();
        back(from || hub);
    }
    /** The tank: required for Autopilot, so then the list has no "Don't estimate". */
    function hwTank(ret) {
        var section = hwSection();
        var required = ap.choice === 'autopilot';
        hwScreen(a('hw_tank_title'), a('hw_tank_intro'), ret ? null : 'tank');
        var select = hwSelect();
        var none = select.querySelector('option[value="none"]');
        none.textContent = required ? a('hw_tank_pick') : Homey.__('pair.tank.auto');
        none.disabled = required;
        shell.appendChild(section.content);
        var go = button('', function () {
            if (ret) { ret(); return; }
            hwHousehold();
        }, true);
        function sync() {
            var ok = !required || hwTankPicked();
            go.disabled = !ok;
            go.textContent = !ok ? a('hw_tank_missing') : ret ? a('done') : t('next');
        }
        // One listener each visit: the block is the same node every time.
        section.content.onchange = section.content.oninput = sync;
        shell.appendChild(go);
        sync();
        back(ret || function () { hwSmart(); });
    }
    /** A row of pills, one or several on: `on(id)` says which, `pick(id)` changes it. */
    function pillRow(ids, label, on, pick) {
        var row = el('div', undefined, 'hwp-chips');
        function show() {
            row.querySelectorAll('button').forEach(function (b) {
                var yes = on(b.dataset.id); b.classList.toggle('on', yes); b.setAttribute('aria-pressed', String(yes));
            });
        }
        ids.forEach(function (id) {
            var chip = el('button', label(id), 'hwp-chip hy-nostyle'); chip.type = 'button'; chip.dataset.id = String(id);
            chip.onclick = function (e) { e.preventDefault(); pick(id); show(); };
            row.appendChild(chip);
        });
        show();
        // A long translation wraps the row: then an even two-column grid, not one stretched pill.
        (window.requestAnimationFrame || setTimeout)(function () { if (row.lastChild.offsetTop > row.firstChild.offsetTop) row.classList.add('is-wrapped'); });
        return row;
    }
    function hwQuestion(label, control, hint) {
        var q = el('div', undefined, 'hw-question');
        q.append(el('p', label, 'hw-question-label'), control);
        if (hint) q.appendChild(el('p', hint, 'register-desc'));
        return q;
    }
    function hwHour(h) { return (h < 10 ? '0' : '') + h + ':00'; }
    /** The household: who lives here and when they use hot water, Autopilot's start before it has learned. */
    function hwHousehold(ret) {
        var hw = hwDraft();
        var answers = JSON.parse(JSON.stringify(hw.household));
        hwScreen(a('hw_household'), a('hw_household_learns'), ret ? null : 'household');
        function select(label, values, current, onchange) {
            var s = document.createElement('select'); s.setAttribute('aria-label', label);
            values.forEach(function (v) { s.add(new Option(v[1], String(v[0]))); });
            s.value = String(current);
            s.onchange = function () { onchange(Number(s.value)); };
            return s;
        }
        var people = [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return [n, String(n)]; });
        var hours = [4, 5, 6, 7, 8, 9, 10].map(function (h) { return [h, hwHour(h)]; });
        var morning = hwQuestion(a('hw_morning'), select(a('hw_morning'), hours, answers.morningHour, function (v) { answers.morningHour = v; }));
        function showMorning() { morning.hidden = answers.workShower !== 'morning' && answers.workShower !== 'both'; }
        shell.append(
            hwQuestion(a('hw_people'), select(a('hw_people'), people, answers.people, function (v) { answers.people = v; })),
            hwQuestion(a('hw_work'), pillRow(['morning', 'evening', 'both', 'varies'], function (id) { return a('hw_work_' + id); },
                function (id) { return answers.workShower === id; }, function (id) { answers.workShower = id; showMorning(); })),
            morning,
            hwQuestion(a('hw_busy'), pillRow([1, 2, 3, 4, 5], function (d) { return a('hw_busy_day_' + d); },
                function (d) { return answers.busyEvenings.indexOf(Number(d)) >= 0; },
                function (d) {
                    var k = answers.busyEvenings.indexOf(d);
                    if (k >= 0) answers.busyEvenings.splice(k, 1); else answers.busyEvenings.push(d);
                }), a('hw_busy_hint')),
            hwQuestion(a('hw_free'), pillRow(['morning', 'daytime', 'evening'], function (id) { return a('hw_free_' + id); },
                function (id) { return answers.freeDay === id; }, function (id) { answers.freeDay = id; })));
        showMorning();
        var go = button(hwAction(ret, 'hw_household'), function () {
            hwSave(go, 'hotwater_household', answers, ret, function () { hw.household = answers; hw.fresh = false; }, hwComfort);
        }, true);
        shell.appendChild(go);
        back(ret || function () { if (hwSection()) hwTank(); else hwSmart(); });
    }
    /** Done on a screen opened from a row: from the summary, while Autopilot runs, it saves now;
     *  from Review it only keeps the answer for Turn on Autopilot. Without `ret`, the next step. */
    function hwAction(ret, key) {
        if (!ret) return t('next');
        return ret === hwSummary && hwRuns() && options.mode === 'repair' ? a('save_now', {name: a(key)}) : a('done');
    }
    function hwSave(b, event, data, ret, keep, next) {
        if (!ret) { keep(); next(); return; }
        if (ret !== hwSummary || !hwRuns()) { keep(); ret(); return; }
        busy(b, async function () {
            await emit(event, data);
            keep();
            if (options.mode === 'pair') { ret(); return; }
            var detail = {hotwater_household: hwHouseholdText(), hotwater_comfort: rangeName(hwDraft().comfort),
                hotwater_legionella: hwLegionellaText(), solar_save: a('hw_row_solar')};
            ret(a('saved_now', {name: detail[event]}));
        });
    }
    var HW_LINES = {
        comfortable: '0,62 40,62 62,24 85,24 100,57 180,62 200,27 260,31 282,74 292,74 300,48 330,52',
        save_some: '0,62 40,62 62,24 85,24 100,57 180,62 200,27 260,31 290,72 296,86 330,86',
        save_most: '0,62 40,62 62,24 85,24 100,57 180,62 200,27 260,31 290,80 300,97 330,97'
    };
    /** An example day for a comfort: hot water through the day, when it heats, and the minimum
     *  (40 L, none under Prioritize savings). Made up, the same for every home. */
    function hwChart(id) {
        var NS = 'http://www.w3.org/2000/svg';
        function node(tag, attrs, text) {
            var n = document.createElementNS(NS, tag);
            Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
            if (text !== undefined) n.textContent = text;
            return n;
        }
        // Drawn on an 88-high plot (y 14 to 102), stretched to PLOT_H so the day fills the panel.
        var PLOT_H = 200, Y = function (y) { return 14 + (y - 14) * PLOT_H / 88; }, BASE = Y(102);
        var svg = node('svg', {viewBox: '0 0 330 ' + (BASE + 16), class: 'hw-chart', role: 'img', 'aria-label': a('hw_comfort_example')});
        var bands = [[40, 24], [180, 20]];
        if (id === 'comfortable') bands.push([284, 14]);
        bands.forEach(function (b) {
            svg.appendChild(node('rect', {x: b[0], y: 14, width: b[1], height: PLOT_H, class: 'hw-chart-band'}));
            svg.appendChild(node('text', {x: b[0] + b[1] / 2, y: 10, 'text-anchor': 'middle', class: 'hw-chart-heats'}, a('hw_chart_heats')));
        });
        if (COMFORT_MINIMUM[id]) {
            svg.appendChild(node('line', {x1: 0, y1: Y(88), x2: 330, y2: Y(88), class: 'hw-chart-min'}));
            svg.appendChild(node('text', {x: 2, y: Y(88) - 4, 'text-anchor': 'start', class: 'hw-chart-tick'}, '40 L'));
        }
        svg.appendChild(node('polyline', {points: HW_LINES[id].split(' ').map(function (p) { var xy = p.split(','); return xy[0] + ',' + Y(Number(xy[1])); }).join(' '), class: 'hw-chart-line'}));
        svg.appendChild(node('line', {x1: 0, y1: BASE, x2: 330, y2: BASE, class: 'hw-chart-axis'}));
        // Each label centred on its hour; the ends held inside the chart.
        [0, 6, 12, 18, 24].forEach(function (h) {
            var anchor = h === 0 ? 'start' : h === 24 ? 'end' : 'middle';
            svg.appendChild(node('text', {x: h / 24 * 330, y: BASE + 13, 'text-anchor': anchor, class: 'hw-chart-tick'}, (h < 10 ? '0' : '') + h));
        });
        return svg;
    }
    // COMFORT_RULES[..].minimum (hotwater-comfort.ts).
    var COMFORT_MINIMUM = {comfortable: true, save_some: true, save_most: false};
    /** Hot water comfort: what Autopilot does when you use more than usual, with an example day. */
    function hwComfort(ret) {
        var hw = hwDraft();
        var current = hw.comfort;
        hwScreen(a('hw_comfort_title'), a('hw_comfort_intro'), ret ? null : 'comfort');
        var pills = el('div', undefined, 'setup-segment setup-range-tabs');
        var panel = el('div', undefined, 'hw-panel');
        function show(id) {
            current = id;
            pills.querySelectorAll('button').forEach(function (b) { var selected = b.dataset.comfort === id;
                b.classList.toggle('is-on', selected); b.setAttribute('aria-pressed', String(selected)); });
            panel.replaceChildren(el('p', a('hw_comfort_line_' + id), 'hw-panel-line'), el('p', a('hw_comfort_example'), 'hw-panel-caption'), hwChart(id));
        }
        HW_COMFORTS.forEach(function (id) {
            var pill = el('button', rangeName(id), 'setup-segment-option hy-nostyle');
            pill.type = 'button'; pill.dataset.comfort = id;
            pill.onclick = function (e) { e.preventDefault(); show(id); };
            pills.appendChild(pill);
        });
        shell.append(el('p', a('hw_comfort_label'), 'hw-question-label'), pills, panel);
        show(current);
        var go = button(hwAction(ret, 'hw_row_comfort'), function () {
            if (ret === hwSummary && current === hw.comfort) { ret(); return; }
            hwSave(go, 'hotwater_comfort', {value: current}, ret, function () { hw.comfort = current; }, hwReview);
        }, true);
        shell.appendChild(go);
        back(ret || function () { hwHousehold(); });
    }
    /** Legionella: 65 °C, or the owner's own from 55 to 70, every interval the pump keeps. */
    function hwLegionella(ret) {
        var hw = hwDraft();
        var choice = hw.legionella.choice === 'custom' ? 'custom' : 'recommended';
        hwScreen(a('hw_legionella_title'), a('hw_legionella_intro', {days: hwLegionellaDays()}));
        var own = document.createElement('select'); own.setAttribute('aria-label', a('hw_legionella_custom'));
        for (var c = LEGIONELLA_MIN; c <= LEGIONELLA_MAX; c++) own.add(new Option(c + ' °C', String(c)));
        own.value = String(choice === 'custom' ? Math.round(hw.legionella.c) : 60);
        var box = radios('hw-legionella', [
            {id: 'recommended', title: a('hw_legionella_recommended'), description: LEGIONELLA_RECOMMENDED + ' °C'},
            {id: 'custom', title: a('hw_legionella_custom'), description: LEGIONELLA_MIN + '–' + LEGIONELLA_MAX + ' °C'}
        ], choice, function (v) { choice = v; picker.hidden = v !== 'custom'; });
        var picker = el('div', undefined, 'hw-inline'); picker.appendChild(own); picker.hidden = choice !== 'custom';
        box.querySelector('input[value="custom"]').closest('.setup-choice').appendChild(picker);
        shell.append(box, el('p', a('hw_legionella_note'), 'register-desc'));
        var go = button(hwAction(ret, 'hw_legionella_title'), function () {
            var value = choice === 'custom' ? {choice: 'custom', c: Number(own.value)} : {choice: 'recommended', c: LEGIONELLA_RECOMMENDED};
            hwSave(go, 'hotwater_legionella', value, ret, function () { hw.legionella = value; });
        }, true);
        shell.appendChild(go);
        back(ret);
    }
    function hwLegionellaDays() { var st = ap.status || {}; return typeof st.legionellaDays === 'number' ? st.legionellaDays : 14; }
    function kw(w) { return w === null || w === undefined ? '' : ' · ' + Math.round(Math.abs(w) / 100) / 10 + ' kW'; }
    // Solar is the home's, not one device's (solar-surplus.ts): every device that uses Autopilot
    // shares one answer, so Hot water setup and Heating setup share this draft and one screen.
    var solarDraft = null, solarLoad = null;
    /** The home's energy meters, once a visit: Solar shows only where one is found, and an owner
     *  who never answered gets the default, solar excess on and tomorrow's sun off. */
    function solarScan() {
        if (solarLoad) return solarLoad;
        solarLoad = emit('solar_scan').catch(function () { return {meters: []}; }).then(function (scan) {
            scan = scan && scan.meters ? scan : {meters: []};
            var never = scan.live === null || scan.live === undefined;
            var solar = {live: never ? true : !!scan.live, forecast: never ? false : !!scan.forecast};
            if (scan.meter || scan.meters.length) solar.meter = scan.meter || scan.meters[0].id;
            solarDraft = {scan: scan, solar: solar, dirty: never};
            return solarDraft;
        });
        return solarLoad;
    }
    // Pairing can be cancelled or a device deselected before Add. Only commit the
    // shared setting after the selected Autopilot devices have actually been added.
    function pendingSolar() {
        return solarDraft && solarDraft.pending && sections.some(function (s) {
            var state = aps[fnOf(s)];
            return state && state.role === solarDraft.pending && state.saved && state.saved.mode === 'autopilot';
        });
    }
    api.applySolar = async function () {
        if (!pendingSolar()) return;
        await emit('solar_save', solarDraft.solar, true);
        solarDraft.pending = false;
    };
    function solarFound() { return !!solarDraft && solarDraft.scan.meters.length > 0; }
    function solarText() {
        var s = solarDraft.solar;
        return a(s.live ? 'hw_row_solar_on' : 'hw_row_solar_off') + ' · ' + a(s.forecast ? 'hw_row_sun_on' : 'hw_row_sun_off');
    }
    /** "Shared", on a row whose setting every Autopilot device uses. */
    function sharedTag(row) {
        row.querySelector('strong').appendChild(el('span', a('shared'), 'setup-shared'));
        return row;
    }
    /** The devices that share the solar excess, in the order the planner hands it out
     *  (SURPLUS_ORDER): this home's, plus those being set up in this pairing. */
    var SOLAR_USERS = [['hotwater', 'solar_hotwater'], ['heating', 'group_heating']];
    function solarUsers() {
        var have = (solarDraft.scan.functions || []).concat(Object.keys(aps), [options.role]);
        return SOLAR_USERS.filter(function (u) { return have.indexOf(u[0]) >= 0; });
    }
    /** The picture: one solar excess, a branch to each device that uses it. */
    function solarPicture() {
        var NS = 'http://www.w3.org/2000/svg';
        function node(tag, attrs, text) {
            var n = document.createElementNS(NS, tag);
            Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
            if (text !== undefined) n.textContent = text;
            return n;
        }
        var users = solarUsers(), GAP = 60, BOX = 36, TOP = 14;
        var mids = users.map(function (u, i) { return TOP + i * GAP + BOX / 2; });
        var cy = Math.max((mids[0] + mids[mids.length - 1]) / 2, 50);
        if (users.length === 1) mids[0] = cy;
        var bottom = Math.max(cy + 58, mids[mids.length - 1] + BOX / 2 + 12);
        var svg = node('svg', {viewBox: '0 0 330 ' + (bottom + 22), class: 'solar-picture', role: 'img', 'aria-label': a('solar_pic_label')});
        var defs = node('defs'), marker = node('marker', {id: 'solar-arrow', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto'});
        marker.appendChild(node('path', {d: 'M0 0 8 4 0 8z', class: 'solar-picture-head'})); defs.appendChild(marker); svg.appendChild(defs);
        var sun = node('g', {transform: 'translate(52 ' + cy + ')', class: 'solar-picture-sun'});
        sun.appendChild(node('circle', {r: 17}));
        for (var k = 0; k < 8; k++) sun.appendChild(node('line', {x1: 0, y1: -24, x2: 0, y2: -31, transform: 'rotate(' + k * 45 + ')'}));
        svg.appendChild(sun);
        svg.appendChild(node('text', {x: 52, y: cy + 54, 'text-anchor': 'middle', class: 'solar-picture-name'}, a('solar_pic_excess')));
        svg.appendChild(node('path', {d: 'M90 ' + cy + ' H150', class: 'solar-picture-line'}));
        users.forEach(function (u, i) {
            var y = mids[i];
            svg.appendChild(node('path', {d: 'M150 ' + cy + ' C175 ' + cy + ' 180 ' + y + ' 205 ' + y, class: 'solar-picture-line', 'marker-end': 'url(#solar-arrow)'}));
            svg.appendChild(node('rect', {x: 212, y: y - BOX / 2, width: 106, height: BOX, rx: 10, class: 'solar-picture-box'}));
            svg.appendChild(node('text', {x: 265, y: y + 5, 'text-anchor': 'middle', class: 'solar-picture-name'}, a(u[1])));
        });
        svg.appendChild(node('text', {x: 165, y: bottom + 14, 'text-anchor': 'middle', class: 'solar-picture-note'}, a('solar_pic_plans')));
        var panel = el('div', undefined, 'hw-panel solar-panel'); panel.appendChild(svg);
        return panel;
    }
    /** Solar: what is shared, the meter where there are several, and the two switches. `save`
     *  gets the button and the answer: each setup saves it as its other answers. */
    function solarScreen(ret, save) {
        var d = solarDraft;
        var solar = {live: d.solar.live, forecast: d.solar.forecast, meter: d.solar.meter};
        hwScreen(a('hw_row_solar'), a('solar_intro'));
        shell.appendChild(solarPicture());
        if (d.scan.meters.length > 1) {
            var pick = document.createElement('select'); pick.setAttribute('aria-label', a('solar_meter'));
            d.scan.meters.forEach(function (m) { pick.add(new Option(m.name + kw(m.w), m.id)); });
            pick.value = solar.meter; pick.onchange = function () { solar.meter = pick.value; };
            shell.appendChild(hwQuestion(a('solar_meter'), pick, a('solar_meter_pick')));
        }
        var box = el('div', undefined, 'setup-choices');
        box.append(toggle('solar-live', a('solar_live'), a('solar_live_hint'), solar.live, function (v) { solar.live = v; }),
            toggle('solar-forecast', a('solar_forecast'), a('solar_forecast_hint'), solar.forecast, function (v) { solar.forecast = v; }));
        shell.appendChild(box);
        var go = button(options.mode === 'repair' && (ret === summary || ret === hwSummary)
            ? a('save_now', {name: a('hw_row_solar')}) : a('done'), function () { save(go, solar); }, true);
        shell.appendChild(go);
        back(ret);
    }
    /** Hot water's Solar: saved at once on the summary, else with Turn on Autopilot. */
    function hwSolar(ret) {
        solarScreen(ret, function (go, solar) {
            hwSave(go, 'solar_save', solar, ret, function () { solarDraft.solar = solar; solarDraft.dirty = ret !== hwSummary || !hwRuns(); });
        });
    }
    /** A setting with its value and Change, as Review and the summary list them. */
    function hwRow(list, title, value, go) {
        var row = el('div', undefined, 'hw-row');
        var copy = el('div'); copy.append(el('strong', title), el('small', value));
        var change = smallAction(a('change'), go);
        change.setAttribute('aria-label', a('change') + ' · ' + title);
        row.append(copy, change);
        list.appendChild(row);
        return row;
    }
    function readingRow(title, temp) {
        var row = el('div', undefined, 'hw-row');
        row.append(el('strong', title), el('span', String(temp).replace('.', a('decimal')) + ' °C'));
        return row;
    }
    function savedNote(text) {
        var note = el('p', '✓ ' + a('saved_now', {name: text}), 'hw-note ap-saved');
        note.setAttribute('role', 'status');
        shell.appendChild(note);
    }
    function confirmChange(title, detail, cancel, apply) {
        hwScreen(title, detail);
        var save = button(a('save'), function () { busy(save, apply); }, true);
        shell.appendChild(save); back(cancel);
    }
    function finishButton(section) {
        var single = options.mode === 'repair' && sections.length === 1;
        var close = single && options.unchanged && options.unchanged();
        var label = section === hwCurrent || close ? a('done') : t('next');
        if (single && !close) label = t('review_changes');
        return button(label, function () {
            ready[section.id] = true;
            if (close && options.unchanged()) Homey.done();
            else if (single) review();
            else hub();
        }, true);
    }
    function hwHouseholdText() {
        var hw = hwDraft(), h = hw.household;
        var learned = hwRuns() && hw.learned && hw.learned.work;
        var people = h.people === 1 ? a('hw_row_person') : a('hw_row_people', {n: h.people});
        var when = h.workShower === 'morning' || h.workShower === 'both' ? a('hw_row_morning', {time: hwHour(h.morningHour)}) : a('hw_work_' + h.workShower);
        return people + ' · ' + when + (learned ? ' · ' + a('hw_row_learned', {time: hwHour(learned.morningHour)}) : '');
    }
    function hwLegionellaText() {
        var l = hwDraft().legionella;
        return l.choice === 'custom' ? a('hw_row_legionella_own', {days: hwLegionellaDays(), c: l.c})
            : a('hw_row_legionella', {days: hwLegionellaDays(), c: LEGIONELLA_RECOMMENDED});
    }
    /** Autopilot's own rows: comfort, household, legionella. */
    function hwAutopilotRows(list, ret) {
        var hw = hwDraft();
        hwRow(list, a('hw_row_comfort'), rangeName(hw.comfort), function () { hwComfort(ret); });
        hwRow(list, a('hw_household'), hwHouseholdText(), function () { hwHousehold(ret); });
        hwRow(list, a('hw_legionella_title'), hwLegionellaText(), function () { hwLegionella(ret); });
    }
    /** Home settings: what every device that uses Autopilot shares. Solar, where there is a meter. */
    function hwHomeRows(after, ret) {
        if (!solarFound()) return;
        var list = el('div', undefined, 'hw-rows');
        after.after(el('h3', a('group_home'), 'setup-group-title'), list);
        sharedTag(hwRow(list, a('hw_row_solar'), solarText(), function () { hwSolar(ret); }));
    }
    /** The last step: everything Autopilot will run with, and Turn on Autopilot to save it all. */
    function hwReview() {
        hwScreen(a('hw_review_title'), a(options.mode === 'pair' ? 'when_added' : 'hw_review_lead'), 'review');
        var list = el('div', undefined, 'hw-rows'); shell.appendChild(list);
        var loading = el('p', t('checking')); list.appendChild(loading);
        var go = button(a(options.mode === 'pair' ? 'when_added' : 'hw_turn_on'), function () { busy(go, async function () {
            var hw = hwDraft();
            await emit('hotwater_household', hw.household);
            await emit('hotwater_comfort', {value: hw.comfort});
            await emit('hotwater_legionella', hw.legionella);
            if (solarFound() && solarDraft.dirty) { await emit('solar_save', solarDraft.solar); solarDraft.dirty = false; }
            await emit('smart_choose', {value: 'autopilot', tank: hwTankChoice()});
            hw.fresh = false;
            ap.status = await smartStatus(); ap.picked = false;
            hwSummary();
        }); }, true);
        go.disabled = true;
        shell.appendChild(go);
        back(function () { hwComfort(); });
        solarScan().then(function () {
            if (!list.isConnected) return;
            list.replaceChildren();
            if (hwSection()) hwRow(list, a('hw_row_tank'), hwTankText(), function () { hwTank(hwReview); });
            hwAutopilotRows(list, hwReview);
            hwHomeRows(list, hwReview);
            // A custom size left out of range on the Tank screen is no tank.
            go.disabled = !hwTankPicked();
        });
    }
    /** Later visits: how hot water runs now, with Change on each row; Done back to the hub. */
    function hwSummary(note) {
        var st = ap.status || {};
        var mode = st.mode;
        hwScreen(a('hw_title'), mode === 'autopilot' ? a(options.mode === 'pair' ? 'when_added' : 'hw_review_lead') : mode === 'spa' ? a('hw_summary_spa') : a('choose_off_desc_hotwater'));
        // A string only: Back and the buttons call it with their click.
        if (typeof note === 'string' && note) {
            var message = el('p', note, 'hw-note ap-saved'); message.setAttribute('role', 'status'); shell.appendChild(message);
        }
        // Heating plans around hot water only when Autopilot runs both.
        var heatingRuns = options.mode === 'pair' ? !!aps.heating && aps.heating.choice === 'autopilot' : !!st.heatingAutopilot;
        if (mode === 'spa' && heatingRuns) shell.appendChild(el('p', a('hw_spa_note'), 'hw-note'));
        var list = el('div', undefined, 'hw-rows'); shell.appendChild(list);
        hwRow(list, a('row_smart'), a(mode === 'autopilot' ? 'choose_on' : mode === 'spa' ? 'choose_spa' : 'choose_off'),
            function () { ap.choice = mode; hwSmart(hwSummary); });
        if (hwSection()) hwRow(list, a('hw_row_tank'), hwTankText(), function () { ap.choice = mode; hwTank(hwSummary); });
        shell.appendChild(finishButton(hwCurrent));
        back(hub);
        if (mode !== 'autopilot') return;
        var more = el('div'); list.appendChild(more);
        solarScan().then(function () { if (more.isConnected) { hwAutopilotRows(more, hwSummary); hwHomeRows(list, hwSummary); } });
    }
    /** How the Smart modes differ for hot water, as Heating setup's grid. */
    function hwCompare(then) {
        hwScreen(a('cmp_title'), '');
        shell.appendChild(compareGrid([
            ['cmp_hw_cheap', {auto: true, spa: true, off: false}],
            ['cmp_hw_learns', {auto: true, spa: true, off: false}],
            ['cmp_hw_price', {auto: 'cmp_price_homey', spa: 'cmp_price_spot', off: false}],
            ['cmp_hw_heating', {auto: true, spa: false, off: false}],
            ['row_solar', {auto: true, spa: false, off: false}],
            ['row_homey_off', {auto: false, spa: true, off: true}],
        ], false));
        shell.appendChild(el('p', a('cmp_note'), 'register-desc'));
        back(then);
    }
    /** A switch as a card, like `radios`' cards: title, one line under it. */
    function toggle(name, title, description, checked, onchange) {
        var card = el('label', undefined, 'setup-source-card setup-choice' + (checked ? ' is-selected' : ''));
        var input = document.createElement('input'); input.type = 'checkbox'; input.name = name; input.checked = checked;
        input.onchange = function () { card.classList.toggle('is-selected', input.checked); onchange(input.checked); };
        var copy = el('span', undefined, 'setup-source-copy');
        copy.append(el('span', title, 'setup-source-title'), el('span', description, 'setup-source-description'));
        card.append(input, copy);
        return card;
    }
    function checklist() {
        var st = ap.status;
        clear(setupTitle(), a('checklist_intro'));
        var list = el('ul', undefined, 'setup-checklist');
        var indoorOk = st.indoor !== null;
        list.appendChild(checkRow(indoorOk, a('indoor'), indoorOk ? st.indoor + ' °C' : a('indoor_missing')));
        var outdoorText = st.outdoorSensor ? (st.outdoorName || a('sensor')) + (st.outdoor !== null ? ' · ' + st.outdoor + ' °C' : ' · ' + a('no_reading'))
            : a('outdoor_forecast');
        list.appendChild(checkRow(st.outdoorSensor && st.outdoor !== null ? true : null, a('outdoor'), outdoorText,
            smallAction(a('choose_outdoor'), function () { outdoorPicker(checklist); })));
        list.appendChild(checkRow(st.prices ? true : null, a('prices'), a(st.prices ? 'prices_dynamic' : 'prices_fixed')));
        var roomOk = st.roomControl === null || st.roomControl === undefined ? null : st.roomControl === 0;
        list.appendChild(checkRow(roomOk, a('room_control'), a(roomOk === false ? 'room_control_on' : roomOk ? 'room_control_off' : 'room_control_unknown')));
        if (ap.choice === 'autopilot') list.appendChild(checkRow(null, a('bt1'), a('bt1_detail')));
        shell.appendChild(list);
        var next = button(t('next'), verifyStep, true);
        next.disabled = !indoorOk || !roomOk;
        if (!roomOk) shell.appendChild(smallAction(a('retry_check'), smart));
        shell.appendChild(next); back(smart);
    }
    function verifyStep() {
        clear(setupTitle(), a('verify_intro'));
        var group = el('section', undefined, 'setup-task-group');
        group.appendChild(el('h3', t('on_pump')));
        var steps = el('ol', undefined, 'setup-pump-steps');
        // Modbus is on already (the app is connected); whether it allows writes, Verify proves.
        [['bt1', 'bt1_detail']].forEach(function (k) {
            var step = el('li'); var copy = el('div'); copy.append(el('strong', a(k[0])), el('p', a(k[1])));
            step.appendChild(copy); steps.appendChild(step);
        });
        group.appendChild(steps); shell.appendChild(group);
        if (ap.status.spaOn) shell.appendChild(el('p', a('spa_note'), 'register-desc'));
        var confirm = document.createElement('input'); confirm.type = 'checkbox';
        var label = el('label', undefined, 'setup-option'); label.append(confirm, el('span', a('verify_confirm')));
        shell.appendChild(label);
        var verify = button(t('verify'), function () { busy(verify, async function () {
            await emit('activate_autopilot');
            ap.status = await smartStatus().catch(function () { return ap.status; });
            var now = indoorReading(ap.status);
            clear(setupTitle(), '');
            var success = el('section', undefined, 'setup-success'); success.setAttribute('role', 'status');
            var check = el('div', '✓', 'setup-success-check'); check.setAttribute('aria-hidden', 'true');
            success.append(check, el('h2', a('success_title')), el('p', a('success_description')));
            if (now) {
                var reading = el('div', undefined, 'setup-success-reading');
                reading.append(el('strong', now[0]), el('span', now[1])); success.appendChild(reading);
            }
            shell.appendChild(success);
            shell.appendChild(toHub());
        }); }, true);
        verify.disabled = true; confirm.onchange = function () { verify.disabled = !confirm.checked; };
        shell.appendChild(verify); back(checklist);
    }
    function done(message, detail) {
        clear(setupTitle(), '');
        var success = el('section', undefined, 'setup-success'); success.setAttribute('role', 'status');
        var check = el('div', '✓', 'setup-success-check'); check.setAttribute('aria-hidden', 'true');
        success.append(check, el('h2', message));
        if (detail) success.appendChild(el('p', detail));
        shell.appendChild(success);
        shell.appendChild(toHub());
    }
    /** Back to the hub with the Smart mode badge brought up to date. */
    function toHub() {
        var b = button(t('next'), function () { busy(b, async function () {
            ap.status = await smartStatus().catch(function () { return ap.status; }); hub();
        }); }, true);
        return b;
    }
    function outdoorPicker(then) {
        clear(setupTitle(), a('outdoor_intro'));
        var current = ap.status && ap.status.outdoorSensor;
        var choice = current ? current.deviceId + ':' + current.capabilityId : 'forecast';
        var search = document.createElement('input'); search.type = 'search'; search.placeholder = t('search');
        search.setAttribute('aria-label', t('search')); search.className = 'setup-search';
        var results = el('div'); results.setAttribute('aria-live', 'polite');
        var save = button(a('save_now', {name: a('row_outdoor')}), function () { busy(save, async function () {
            if (choice === (current ? key(current) : 'forecast')) { then(); return; }
            var ref = choice === 'forecast' ? null : list.find(function (s) { return key(s) === choice; });
            if (!ref && choice !== 'forecast') throw new Error(t('unavailable'));
            await emit('set_outdoor_sensor', ref ? {deviceId: ref.deviceId, capabilityId: ref.capabilityId} : null);
            ap.status = await smartStatus(); then(then === summary ? a('row_outdoor') : undefined);
        }); }, true);
        shell.append(search, results, save); back(then);
        var list = [];
        function row(id, title, detail, reading, enabled) {
            var r = el('label', undefined, 'setup-sensor');
            var input = document.createElement('input'); input.type = 'radio'; input.name = 'outdoor'; input.checked = choice === id;
            input.disabled = !enabled && choice !== id;
            input.onchange = function () { choice = id; };
            var info = el('span', title); if (detail) info.appendChild(el('small', detail));
            r.append(input, info, el('span', reading || '')); results.appendChild(r);
        }
        function draw() {
            results.replaceChildren();
            row('forecast', a('use_forecast'), a('use_forecast_desc'), '', true);
            var q = search.value.trim().toLowerCase();
            list.filter(function (s) { return !q || [s.name, s.room, s.app].join(' ').toLowerCase().includes(q); }).slice(0, 30)
                .forEach(function (s) {
                    var valid = s.available && s.value !== null && s.value >= -50 && s.value <= 50;
                    var age = s.updatedAt ? new Date(s.updatedAt).toLocaleString() : t('unknown_age');
                    row(key(s), s.name, [s.room, age].filter(Boolean).join(' · '), valid ? s.value + ' °C' : t('unavailable'), valid);
                });
        }
        search.oninput = draw;
        emit('get_outdoor_sensors').then(function (all) { list = all; draw(); }).catch(fail);
        draw();
    }
    function open(section) {
        if (fnOf(section) === 'hotwater') { hwOpen(section); return; }
        if (section.role === 'smart') { useAp(section.fn || options.role); smart(); return; }
        if (section.role === 'heating') {
            heating = section;
            useAp('heating');
            // A fast tap can beat the hub's background status request.
            if (flowing() && options.mode === 'repair' && !ap.status) {
                clear(t('heating'), t('checking'));
                var request = error;
                back(hub);
                smartStatus().then(function (st) {
                    if (request !== error) return;
                    ap.status = st;
                    ap.choice = st.mode;
                    open(section);
                }).catch(function (err) { if (request === error) fail(err); });
                return;
            }
            // Later visits open on the summary: in Repair once something is set, in pairing once done.
            var set = options.mode === 'repair' ? active || readHomey || (ap.status && ap.status.mode !== 'off') : ready[section.id];
            if (flowing() && set) { summary(); return; }
            if (heating.zones) zones(); else if (flowing()) steer(); else temperature(); return;
        }
        clear(section.title, section.description);
        shell.appendChild(section.content);
        shell.appendChild(button(t('save_section'), function () {
            var invalid = section.content.querySelector('input:invalid');
            if (invalid) { invalid.reportValidity(); return; }
            ready[section.id] = true; hub();
        }, true)); back(hub);
    }
    /** The function whose Smart mode a section sets up, if any: heating's is part of Heating setup,
     *  hot water's follows its tank (`smart` on the section) or is a section of its own. */
    function fnOf(section) {
        if (section.role === 'smart') return section.fn || options.role;
        if (section.role === 'heating' && flowing()) return 'heating';
        return section.smart || null;
    }
    function hub() {
        if (aps.heating) resetDraft(aps.heating);
        clear(t('title'), t('intro'));
        sections.forEach(function (section) {
            var menu = button('', function () { open(section); }); menu.className = 'setup-menu hy-nostyle';
            var text = el('span'); text.append(el('strong', section.title), el('small', section.description));
            // Each function's own Smart mode: never whichever was opened last.
            var mine = aps[fnOf(section)];
            var badge = !ready[section.id] ? t('needs_setup') : mine && mine.status ? apBadge(mine.status) : t('ready');
            menu.append(text, el('span', badge + ' ›')); shell.appendChild(menu);
        });
        // The next screen says what saving does and saves: this one only leads there.
        var next = button(t(options.mode === 'repair' ? 'review_changes' : 'review'), review, true);
        next.disabled = sections.some(function (s) { return !ready[s.id]; }); shell.appendChild(next);
        back(function () {
            shell.hidden = true; navigation.hidden = true;
            Array.from(form.children).forEach(function (n) { if (n !== shell && n !== parking) n.hidden = false; });
            if (options.consent) options.consent.hidden = true;
            view.querySelector('.pair-hero').classList.remove('setup-hero', 'setup-source-hero');
            heading(originalTitle, originalIntro);
        });
    }
    /** The last step: what saving does to the devices, grouped by why, from the same plan the
     *  devices follow (pairing: what gets added; Repair: what changes). */
    function review() {
        var pair = options.mode === 'pair';
        clear(t(pair ? 'gets_added' : 'what_changes'), t(pair ? 'gets_added_intro' : 'what_changes_intro'));
        if (pair && pendingSolar()) shell.appendChild(el('p', a('group_home') + ' · ' + a('hw_row_solar') + ' · ' + solarText(), 'hw-note'));
        var list = el('div', undefined, 'setup-changes'); shell.appendChild(list);
        var loading = el('p', t('checking')); list.appendChild(loading);
        if (zoneLabel()) shell.appendChild(el('p', t('thermostat_zone_review').replace('__zone__', zoneLabel()), 'register-desc'));
        if (useHomey) shell.appendChild(el('p', pair ? t('pending_hint') : t('active_note'), 'register-desc'));
        if (options.consent) { options.consent.hidden = false; options.consent.style.display = 'block'; shell.appendChild(options.consent); }
        var save = button(pair ? Homey.__('pair.devices.add') : t('save_changes'), function () {
            busy(save, async function () {
                await options.commit();
            });
        }, true);
        save.disabled = true;
        shell.appendChild(save); back(hub);
        var preview = options.preview ? options.preview() : Promise.resolve([]);
        var timer;
        var timeout = new Promise(function (resolve, reject) {
            timer = setTimeout(function () { reject(new Error(t('request_timeout'))); }, 20000);
        });
        Promise.race([preview, timeout]).then(function (devices) {
            if (!save.isConnected) return;
            loading.remove();
            var any = false;
            devices.forEach(function (d) {
                if (!d.groups.length) return;
                any = true;
                var card = el('section', undefined, 'setup-change-device');
                card.appendChild(el('h3', d.name));
                d.groups.forEach(function (g) {
                    var row = el('div', undefined, 'setup-change ' + (g.kind === 'add' ? 'is-add' : 'is-remove'));
                    row.appendChild(el('span', g.kind === 'add' ? '+' : '−', 'setup-change-mark'));
                    var copy = el('div');
                    copy.append(el('strong', g.reason === 'count' ? t('changes.count').replace('__n__', g.count) : g.names.join(', ')),
                        el('span', g.reason === 'count' ? t('changes.count_detail') : t('changes.' + g.reason)));
                    row.appendChild(copy); card.appendChild(row);
                });
                list.appendChild(card);
            });
            if (!any) list.appendChild(el('p', t('changes.none')));
            save.disabled = false;
        }).catch(function (err) {
            if (!save.isConnected) return;
            loading.remove(); fail(err);
            save.before(button(a('retry_check'), review));
        }).finally(function () { clearTimeout(timer); });
    }
    function park(s) {
        if (s.sources) parking.appendChild(s.sources);
        if (s.zones) parking.appendChild(s.zones);
        if (s.content) parking.appendChild(s.content);
    }
    api.mount = function (entries) { entries.forEach(park); };
    api.start = function (entries) {
        sections = entries;
        sections.forEach(function (s) { if (s.role === 'smart') ready[s.id] = true; });
        // Repair: Heating is already set up. Pairing: it is done when the owner has been through it.
        if (options.smart && options.mode === 'repair') sections.forEach(function (s) { if (s.role === 'heating') ready[s.id] = true; });
        if (sections.some(fnOf))
            sections.forEach(function (s) {
                var fn = fnOf(s);
                if (!fn) return;
                var mine = useAp(fn);
                smartStatus().then(function (st) {
                    if (!st || mine.status || mine.picked) return;
                    mine.status = st; mine.choice = st.mode;
                    if (options.mode === 'repair' && fn === 'hotwater' && st.tank) ready[s.id] = true;
                    if (!shell.querySelector('.setup-menu')) return;
                    if (options.mode === 'repair' && sections.length === 1 && st.mode === 'autopilot' &&
                        (fn === 'hotwater' || s.role === 'heating')) open(s);
                    else hub();
                }).catch(function () {});
            });
        sections.forEach(park);
        hub();
    };
    api.indoorConfig = function () {
        if (aps.heating && aps.heating.choice === 'autopilot' && flowing())
            return readHomey && validated ? {sensors: selected.slice(), state: 'read'} : null;
        return useHomey && validated ? draft() : null;
    };
    /** Pairing: each function's Smart mode and the answers that go with it, for the new devices. */
    api.choices = function () {
        var out = {};
        Object.keys(aps).forEach(function (fn) { if (aps[fn].saved) out[fn] = aps[fn].saved; });
        return out;
    };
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
