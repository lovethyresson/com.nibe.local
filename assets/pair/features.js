/* Used by repair/features.html only — pairing picks features per device in the
 * device picker (devices.js) instead.
 * Renders the feature-group checklist (with per-capability overrides) and applies
 * the final selection to the device being repaired. */
/* global Homey */

Homey.setTitle(Homey.__('pair.features.title'));

var context = null;
var detection = null;
var setup;
var setupSections = [];

function groupChecked(group) {
    // Repair: start from the current selection. Pair with detection: start
    // from the recommendation. Otherwise (detection skipped): everything on.
    if (context.selection && context.selection.groups)
        return context.selection.groups[group.id] !== false;
    if (detection && detection.recommendations && detection.recommendations[group.id])
        return detection.recommendations[group.id].recommended;
    return true;
}

function unsupported(register) {
    return !!(detection && detection.unsupported
        && detection.unsupported.indexOf(register.name) !== -1);
}

function registerChecked(group, register, checked) {
    var overrides = context.selection && context.selection.overrides;
    // A missed scan is evidence, not consent to remove an existing capability.
    if (context.installed?.includes(register.name)) return true;
    if (overrides && typeof overrides[register.name] === 'boolean'
        && (overrides[register.name] || !register.optIn))
        return overrides[register.name];
    if (checked && unsupported(register))
        return false;
    // Opt-in registers (wireless sensor slots) are off unless this detection pass read them.
    if (register.optIn)
        return checked && !!(detection && detection.samples && detection.samples[register.name]
            && detection.samples[register.name].read);
    return checked;
}

// The candidates detection found alive for a register, or null when it declares none.
function sourcesFor(register) {
    var choices = detection && detection.choices;
    var sources = choices && choices[register.name];
    return (sources && sources.length) ? sources : null;
}

// Which candidate starts selected: the address this device already reads, if it is still one of
// the offered candidates, otherwise the first live one. A stored address that is no longer
// offered means the pump changed under the device, and falling back beats preselecting nothing.
function selectedSource(register, sources) {
    var addresses = context.selection && context.selection.addresses;
    var stored = addresses && addresses[register.name];
    if (context.indoorSensors && stored === 26) stored = context.indoorNativeAddress;
    for (var i = 0; i < sources.length; i++)
        if (sources[i].address === stored)
            return stored;
    return sources[0].address;
}

// What sensor this capability is actually reading. With one live candidate that is a statement
// ("Using: climate system 1 average — 23.5"); with several it becomes a radio group, because
// they are different quantities and only the user knows which one they mean. Either way the
// sensor is named — "Indoor temperature" alone tells you nothing about where it comes from,
// which is what made pairing confusing.
function renderSources(register, parent) {
    var sources = sourcesFor(register);
    if (!sources)
        return;
    var chosen = selectedSource(register, sources);

    var box = document.createElement('div');
    box.className = 'register-sources';

    if (sources.length === 1) {
        var saved = context.selection?.addresses?.[register.name];
        // With no picker the resolver keeps an existing source, even if a different one answered.
        if (context.indoorSensors && saved === 26) saved = context.indoorNativeAddress;
        if (saved && saved !== sources[0].address) return;
        var only = document.createElement('div');
        only.className = 'register-desc';
        only.textContent = Homey.__('pair.sources.using') + ' ' + nibeSourceLabel(sources[0])
            + (sources[0].value === undefined || sources[0].value === null
                ? '' : ' · ' + sources[0].value + ' °C');
        box.appendChild(only);
        parent.appendChild(box);
        return;
    }

    var prompt = document.createElement('div');
    prompt.className = 'register-desc';
    prompt.textContent = Homey.__('pair.sources.prompt');
    box.appendChild(prompt);

    sources.forEach(function (source) {
        var option = document.createElement('label');
        option.className = 'source-option';
        var radio = document.createElement('input');
        radio.type = 'radio';
        // One radio group per register, keyed by name so several can coexist on the page.
        radio.name = 'source:' + register.name;
        radio.value = String(source.address);
        radio.checked = source.address === chosen;
        radio.dataset.source = register.name;
        option.appendChild(radio);

        var text = ' ' + nibeSourceLabel(source);
        if (source.value !== undefined && source.value !== null)
            text += ' — ' + source.value + ' °C';
        option.appendChild(document.createTextNode(text));
        box.appendChild(option);
    });
    parent.appendChild(box);
}

function evidenceText(group) {
    if (!detection || !detection.recommendations || !detection.recommendations[group.id])
        return '';
    return Homey.__('pair.evidence.' + detection.recommendations[group.id].evidence);
}

function render() {
    var list = document.getElementById('groups');
    var intro = document.querySelector('#nibe-repair-setup .pair-hero-sub');
    if (!detection) {
        intro.removeAttribute('data-i18n');
        intro.textContent = Homey.__('pair.setup.skipped_repair');
    }
    var search = document.createElement('input');
    search.type = 'search';
    search.className = 'setup-search';
    search.placeholder = Homey.__('pair.setup.find_feature');
    search.setAttribute('aria-label', search.placeholder);
    var filter = document.createElement('label');
    filter.className = 'setup-option';
    var changed = document.createElement('input');
    changed.type = 'checkbox';
    filter.append(changed, document.createTextNode(' ' + Homey.__('pair.setup.changes_only')));
    var result = document.createElement('p');
    result.setAttribute('role', 'status');
    list.before(search, filter, result);
    var filters = [];
    function applyFilters() {
        var query = search.value.trim().toLocaleLowerCase();
        var any = filters.map(function (f) { return f(query, changed.checked); }).some(Boolean);
        result.textContent = any ? '' : Homey.__('pair.setup.no_matches');
    }
    search.oninput = changed.onchange = applyFilters;
    list.innerHTML = '';
    context.groups.forEach(function (group, index) {
        var checked = groupChecked(group);

        var item = document.createElement('div');
        item.className = 'feature-group';

        var row = document.createElement('div');
        row.className = 'feature-row';

        var label = document.createElement('label');
        label.className = 'feature-label';
        var toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = checked;
        toggle.dataset.group = group.id;
        label.appendChild(toggle);
        label.appendChild(document.createTextNode(' ' + group.name));
        row.appendChild(label);

        var hint = document.createElement('span');
        hint.className = 'evidence';
        row.appendChild(hint);
        item.appendChild(row);

        var details = document.createElement('div');
        details.className = 'registers';
        group.registers.forEach(function (register, registerIndex) {
            // A retired register (Heating's old room sensor rows) is shown only while it is on,
            // so it can be switched off; it is never offered again.
            var overrides = context.selection && context.selection.overrides;
            if (register.retired && !(overrides && overrides[register.name] === true))
                return;
            var regLabel = document.createElement('label');
            regLabel.className = 'register-label';
            var regBox = document.createElement('input');
            regBox.type = 'checkbox';
            regBox.checked = registerChecked(group, register, checked);
            regBox.dataset.register = register.name;
            regBox.defaultChecked = regBox.checked;
            regBox.dataset.missing = unsupported(register) ? '1' : '';
            regBox.dataset.initial = String(context.installed ? context.installed.includes(register.name) : regBox.checked);
            regLabel.appendChild(regBox);
            regLabel.appendChild(document.createTextNode(' ' + register.title + ' '));

            var badge = document.createElement('span');
            badge.className = 'badge ' + (register.adjustable ? 'badge-adjustable' : 'badge-insight');
            badge.textContent = Homey.__(register.adjustable ? 'pair.badge.adjustable' : 'pair.badge.insight');
            regLabel.appendChild(badge);

            // Say why a box arrived unticked, rather than letting it look like a glitch.
            if (unsupported(register)) {
                var noData = document.createElement('span');
                noData.className = 'badge badge-nodata';
                noData.textContent = Homey.__('pair.devices.notdetected');
                regLabel.appendChild(noData);
            }

            var feature = document.createElement('div');
            feature.className = 'register-choice';
            feature.appendChild(regLabel);
            if (register.description) {
                var desc = document.createElement('p');
                desc.className = 'register-desc';
                desc.textContent = register.description;
                var info = nibeDisclosure(Homey.__('pair.setup.details') + ' · ' + register.title,
                    'register-info-' + index + '-' + registerIndex, desc);
                info.className = 'register-info';
                feature.append(info, desc);
            }
            details.appendChild(feature);
        });
        item.appendChild(details);

        row.appendChild(nibeDisclosure(group.name, 'repair-registers-' + index, details, function () {
            Homey.emit('track_ui', {view: 'repair_features', button: 'expand_group'}, function () {});
        }));

        var disclosure = row.querySelector('.expand');
        var boxes = Array.from(details.querySelectorAll('input'));
        var previous;
        function update() {
            var count = boxes.filter(function (b) { return b.checked; }).length;
            var missing = boxes.filter(function (b) { return b.checked && b.dataset.missing; }).length;
            toggle.indeterminate = count > 0 && count < boxes.length;
            hint.textContent = [count + '/' + boxes.length, missing ? missing + ' · ' + Homey.__('pair.setup.unconfirmed')
                : detection ? evidenceText(group) : Homey.__('pair.setup.unchecked')].filter(Boolean).join(' · ');
        }
        // Keep the group's enabled flag distinct from its individual overrides.
        // A mixed checkbox may be backed by either flag. A round trip restores all exceptions.
        toggle.onchange = function () {
            if (previous && previous.enabled === toggle.checked) {
                boxes.forEach(function (b, i) { b.checked = previous.values[i]; });
                previous = null;
            } else {
                previous = {enabled: !toggle.checked, values: boxes.map(function (b) { return b.checked; })};
                boxes.forEach(function (b) { b.checked = toggle.checked; });
            }
            update();
        };
        details.onchange = function () { previous = null; update(); };
        var expanded;
        filters.push(function (query, changesOnly) {
            var filtering = !!query || changesOnly;
            if (filtering && expanded === undefined) expanded = !details.hidden;
            var any = false;
            boxes.forEach(function (b) {
                var label = b.closest('.register-choice');
                var relevant = b.dataset.initial !== String(b.checked) || !!b.dataset.missing;
                label.hidden = (changesOnly && !relevant) || (!!query &&
                    !(group.name + ' ' + label.textContent).toLocaleLowerCase().includes(query));
                if (!label.hidden) any = true;
            });
            item.hidden = !any && filtering;
            toggle.disabled = filtering;
            if (filtering || expanded !== undefined) {
                details.hidden = filtering ? false : !expanded;
                disclosure.setAttribute('aria-expanded', String(!details.hidden));
            }
            if (!filtering) expanded = undefined;
            return !item.hidden;
        });
        update();
        list.appendChild(item);
    });
    if (context.tanks) setupSections.push({id: 'hotwater', role: 'hotwater',
        title: Homey.__('pair.setup.hotwater'), description: Homey.__('pair.tank.hint'),
        content: tankBlock(context.tanks, context.selection && context.selection.hotwater, 'repair')});
    if (context.role === 'heating' && context.indoorSupported !== false) {
        var sources = document.createElement('div');
        context.groups.forEach(function (g) { g.registers.forEach(function (r) {
            if (r.name === 'measure_temperature') renderSources(r, sources);
        }); });
        if (!sources.childNodes.length) sources.textContent = Homey.__('pair.setup.no_nibe_sources');
        // Repair preselects the zone stored by an earlier choice; a device that never chose has none.
        var stored = context.selection && context.selection.addresses && context.selection.addresses.target_temperature;
        var zones = nibeZoneCards(detection && detection.choices && detection.choices.target_temperature,
            {name: 'source:target_temperature', stored: stored});
        setupSections.push({id: 'heating', role: 'heating', title: Homey.__('pair.setup.heating'),
            description: Homey.__('pair.setup.heating_intro'), sources: sources, zones: zones});
    }
    setup = new NibeSetup({mode: 'repair', indoorSensors: context.indoorSensors, indoorNativeAddress: context.indoorNativeAddress,
        summary: function () { return [{role: context.role, name: context.deviceName || context.role}]; },
        intro: intro.textContent, address: context.address, choices: featureChoices, commit: commitFeatures});
    document.getElementById('save').textContent = Homey.__('pair.setup.next');
    document.getElementById('save').style.display = 'block';
}

function featureChoices() {
    var selection = {groups: {}, overrides: {}};
    document.querySelectorAll('input[data-group]').forEach(function (toggle) {
        selection.groups[toggle.dataset.group] = toggle.checked;
    });
    document.querySelectorAll('input[data-register]').forEach(function (box) {
        selection.overrides[box.dataset.register] = box.checked;
    });
    selection.sources = {};
    document.querySelectorAll('input[data-source]:checked').forEach(function (radio) {
        selection.sources[radio.dataset.source] = Number(radio.value);
    });
    var tank = tankValue('repair');
    if (tank)
        selection.hotwater = tank;
    return selection;
}

function commitFeatures(selection) {
    Homey.showLoadingOverlay();
    Homey.emit('track_ui', {view: 'repair_features', button: 'save'}, function () {});
    // This view is used by the repair flow only (pairing uses the device picker);
    // applying the selection to the device is all that's left.
    return new Promise(function (resolve, reject) {
        Homey.emit('selection_done', selection, function (err) {
            Homey.hideLoadingOverlay();
            if (err) reject(err);
            else { Homey.done(); resolve(); }
        });
    });
};

document.getElementById('save').onclick = function (e) {
    e.preventDefault(); setup.start(setupSections);
};

// A failed lookup must leave the user a way to retry without starting Repair over.
function loadFeatures() {
    Homey.showLoadingOverlay();
    function failed(err) {
        Homey.hideLoadingOverlay();
        var retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'homey-button-secondary';
        retry.textContent = Homey.__('pair.detect.retry'); retry.onclick = loadFeatures;
        document.getElementById('groups').replaceChildren(
            document.createTextNode(err?.message || String(err || Homey.__('pair.setup.request_timeout'))), retry);
    }
    Homey.emit('get_context', {}, function (err, ctx) {
        if (err || !ctx) { failed(err); return; }
        context = ctx;
        Homey.emit('get_detection', {}, function (err2, det) {
            if (err2) { failed(err2); return; }
            detection = det || null;
            render();
            Homey.hideLoadingOverlay();
        });
    });
}
loadFeatures();
