// The pump can echo an accepted value before discarding it. A lost reply
// also leaves the outcome unknown. Verify once settled, without guessing
// another word order or sending the same command a second time.
export async function restoreProbe(target, original, restore, wait, readBack) {
    try {
        await restore();
    } catch {
        // The request may still have reached the pump.
    }
    await wait();
    let actual;
    try {
        actual = await readBack();
    } catch {
        // The error below includes the setting the owner needs to check.
    }
    if (actual !== original)
        throw new Error(`Could not confirm restoration of ${target} to ${original}. Check the pump before continuing.`);
}
