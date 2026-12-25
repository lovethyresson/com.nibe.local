/* The hot water tank choice, shared by the repair features view and the pairing device picker.
 *
 * The tank size is REQUIRED for the estimate and cannot be derived: working it out from delivered
 * energy was tested against a real pump and measured 436 L for a 176 L tank, because hot water
 * used during a charge only makes the charge longer and that heat is indistinguishable from tank
 * volume. So the first option declines the feature rather than guessing, which is also what keeps
 * this screen unable to fail.
 *
 * The block holds the choice for as long as the view is open and is never shown: Hot Water Setup
 * (setup.js `tankRows`) draws the tanks as rows and writes the owner's pick here.
 */

/* eslint-disable no-unused-vars */

function tankBlock(config, current, idPrefix) {
    var wrap = document.createElement('div');
    wrap.dataset.tank = idPrefix;
    wrap.config = config;

    var select = document.createElement('select');
    select.className = 'tank-select';
    select.id = idPrefix + '-tank';
    /* First and default: no tank, no estimate. The app cannot work the volume out for itself —
       that was tried and measured 436 L for a 176 L tank — so declining is a real answer rather
       than a fallback, and it keeps this screen unable to fail. */
    ['none'].concat(config.tanks.map(function (tank) { return tank.id; }), 'custom').forEach(function (id) {
        select.add(new Option(id, id));
    });
    select.value = (current && current.tankId) || 'none';
    // A retired catalogue entry still has a known volume on older installations.
    if (!select.value) select.value = current?.litres ? 'custom' : 'none';

    // Pre-filled from a stored figure, so reopening Repair does not silently blank a number already entered.
    var custom = document.createElement('input');
    custom.type = 'number';
    custom.className = 'tank-litres';
    custom.id = idPrefix + '-litres';
    custom.min = config.minLitres;
    custom.max = config.maxLitres;
    custom.step = '1';
    if (select.value === 'custom' && current && current.litres)
        custom.value = current.litres;

    // A size counts only for "Other tank": then it has to be there and in range.
    var sync = function () {
        custom.required = select.value === 'custom';
        custom.disabled = select.value !== 'custom';
    };
    select.onchange = custom.oninput = sync;
    sync();
    wrap.append(select, custom);
    return wrap;
}

/* Read the block back. Always returns something valid — the driver re-validates against its own
   catalogue anyway, since a pairing view is untrusted input. */
function tankValue(idPrefix) {
    var select = document.getElementById(idPrefix + '-tank');
    if (!select)
        return null;
    var field = document.getElementById(idPrefix + '-litres');
    var litres = Number(field.value);
    if (select.value === 'custom' && !field.validity.valid)
        throw new Error(Homey.__('pair.setup.volume_range'));
    /* No inletC: the cold-water inlet is observed from the tank's own lower sensor rather than
       asked for. The driver leaves any previously stored override alone. */
    return {
        tankId: select.value,
        litres: select.value === 'custom' && litres ? litres : null
    };
}
