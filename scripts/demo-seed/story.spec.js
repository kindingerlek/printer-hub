// The demo's story: always the same people, events and values, told in order.
// Dates count back from the day it runs. Run it with scripts/demo-seed/reset.sh,
// which also writes docs/demo-story.md from the sentences here.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { PRESETS } = require('../../lib/permissions');
const { snapshot } = require('./snapshot');
const {
  PHONE, ids, rolls, plans, files, requests, key, control, spoolman, signIn, answer, call, get, post, patch, put, upload, sessions,
  date, dayStart, at, wait, chapter, event, writeStory, signUp, addUser, setPhoto, addFilament, buy, load, chipIn, addFile, addVersion,
  ask, approve, reject, revise, enqueue, update, start, finish, stop, settleStopped, madeFor, close, deliver, until, printerState,
  plan, maintain, repair, spend, pay, rows, picture,
} = require('./hub');

test.describe.configure({ mode: 'serial' });

chapter('The workshop opens', async () => {
  await at(1, 9);
  await signUp(process.env.SETUP_CODE);
  await event('Admin set the currency to US dollars and the energy price to $0.16 per kWh.', async () => {
    await patch('admin', '/api/display-settings', { currency: 'USD' });
    await patch('admin', '/api/cost-settings', { energyTariff: '0.16' });
    await spoolman('POST', '/setting/currency', JSON.stringify('USD'));
  });
  await addUser('alice.carter', 'Alice Carter', 'operator', true);
  await addUser('ben.walker', 'Ben Walker', 'operator', true);
  await addUser('chloe.morgan', 'Chloe Morgan', 'member', true);
  await addUser('daniel.reed', 'Daniel Reed', 'member', false);
  await addUser('emma.stone', 'Emma Stone', 'viewer', false);
  await addUser('frank.hughes', 'Frank Hughes', 'operator', false);
  await event('Admin joined the partners who share costs.', () => patch('admin', `/api/users/${ids.admin}`, { partner: true }));
  await event('Admin gave Alice a library limit of 500 MB.', () => patch('admin', `/api/users/${ids['alice.carter']}`, { quotaMb: 500 }));
  await event('Admin limited Daniel to the Kobra X.', () => patch('admin', `/api/users/${ids['daniel.reed']}`, { permissions: { ...PRESETS.member, printers: ['kobrax'] } }));

  await at(1, 11);
  await event('Admin set the Adventurer 5M to wait for work instead of starting with a sample print.', () => patch('admin', '/api/printer-setup/ad5m', { startPrinting: false }));
  await event('Admin set the Kobra X timelapses to one picture every 2 layers and 20 seconds long.', () => patch('admin', '/api/printer-setup/kobrax', { timelapseEvery: { layers: 2 }, timelapseLength: 20 }));
  await event('Admin added a simulated printer called Test Bench.', () => post('admin', '/api/printer-setup', { type: 'mock', name: 'Test Bench' }));
  await event('Admin removed Test Bench after trying it.', () => call('admin', 'DELETE', '/api/printer-setup/test-bench'));
  await until('both printers are ready', async () => (await printerState('ad5m'))?.status === 'idle' && (await printerState('kobrax'))?.status === 'idle');
  const own = (printer, shares) => post('admin', '/api/printer-assets', { action: 'ownership', printer, revision: 0, owners: shares.map(([who, weight]) => ({ id: ids[who], weight })) });
  await event('Admin recorded who owns the Adventurer 5M: Admin 50%, Alice 30% and Ben 20%.', () => own('ad5m', [['admin', '50'], ['alice.carter', '30'], ['ben.walker', '20']]));
  await event('Admin recorded who owns the Kobra X: Admin 40%, Alice 30% and Ben 30%.', () => own('kobrax', [['admin', '40'], ['alice.carter', '30'], ['ben.walker', '30']]));
  await event('Admin set the hour meter of the Adventurer 5M to 412 hours.', () => post('admin', '/api/maintenance/meter/ad5m', { kind: 'reading', hours: 412, reason: 'First reading from the printer’s screen' }));
  await event('Admin set the hour meter of the Kobra X to 96 hours.', () => post('admin', '/api/maintenance/meter/kobrax', { kind: 'reading', hours: 96, reason: 'First reading from the printer’s screen' }));

  await at(1, 18);
  await setPhoto('alice.carter', 'alice.jpg');
  await setPhoto('chloe.morgan', 'chloe.jpg');
  await event('Emma turned off notifications about printers coming back online.', () => put('emma.stone', '/api/notifications/settings', { types: [{ type: 'printer.online', bell: false, push: false }] }));
});

chapter('Filament and files', async () => {
  await at(2, 9);
  await addFilament('white', 'Aurora Filaments', 'Snow White PLA', 'PLA', 2499, 'F1F0ED', { article_number: 'AUR-PLA-001' });
  await addFilament('pink', 'Aurora Filaments', 'Matte Pink PLA', 'PLA', 2799, 'EF60A3', { article_number: 'AUR-PLA-014', settings_extruder_temp: 215 });
  await addFilament('blue', 'Aurora Filaments', 'Ocean Blue PLA', 'PLA', 2499, '1976D2', { article_number: 'AUR-PLA-006' });
  await addFilament('gray', 'PolyPrint Labs', 'Graphite Gray PLA+', 'PLA', 2599, '9EA6B4', { article_number: 'POL-PLP-007', settings_extruder_temp: 215 });
  await addFilament('orange', 'PolyPrint Labs', 'Sunset Orange PLA', 'PLA', 2199, 'E0883A', { article_number: 'POL-PLA-003' });
  await addFilament('tpu', 'PolyPrint Labs', 'Signal Red TPU 95A', 'TPU', 3499, 'D32F2F', { article_number: 'POL-TPU-001', density: 1.21, settings_extruder_temp: 225, settings_bed_temp: 50 });
  await addFilament('green', 'Voltic 3D', 'Leaf Green PLA', 'PLA', 1999, '43A047', { article_number: 'VOL-PLA-002', settings_extruder_temp: 205 });
  await addFilament('petg', 'Voltic 3D', 'Black PETG', 'PETG', 2399, '252525', { article_number: 'VOL-PTG-001', density: 1.27, settings_extruder_temp: 240, settings_bed_temp: 75 });
  await addFilament('abs', 'Voltic 3D', 'Natural ABS', 'ABS', 2299, 'E8DFC8', { article_number: 'VOL-ABS-004', density: 1.04, settings_extruder_temp: 245, settings_bed_temp: 100 });

  await at(2, 14);
  await buy('admin', 'white', { location: 'Kobra X', lot: 'A2610-11', paid: { admin: 1250, 'alice.carter': 1249 } });
  await buy('alice.carter', 'pink', { grams: 260, price: 2799, location: 'Kobra X', lot: 'A2609-32', comment: 'Almost empty: buy another one', paid: { 'alice.carter': 728 } });
  await buy('ben.walker', 'gray', { location: 'Kobra X', lot: 'P7781', paid: { 'ben.walker': 1300, admin: 1299 } });
  await buy('admin', 'orange', { location: 'Adventurer 5M', lot: 'P7802', paid: { admin: 2199 } });
  await load('alice.carter', 'kobrax', 0, 'white');
  await load('alice.carter', 'kobrax', 1, 'pink');
  await load('ben.walker', 'kobrax', 3, 'gray');
  await load('admin', 'ad5m', 0, 'orange');

  await at(3, 13);
  await addFile('alice.carter', 'vaseModel', 'Spiral vase.stl', { folder: 'Decor', tags: ['decor', 'vase'], model: 'vase' });
  await addFile('alice.carter', 'lampModel', 'Star lamp.stl', { folder: 'Decor/Lamps', tags: ['decor', 'light'], model: 'star' });
  await addFile('ben.walker', 'gearModel', '12-tooth gear.stl', { folder: 'Parts', tags: ['mechanical'], model: 'gear' });
  await addFile('admin', 'hexModel', 'Hexagonal pen holder.stl', { folder: 'Office', tags: ['organizer'], model: 'hex' });
  await addFile('admin', 'boxModel', 'Storage box.stl', { folder: 'Office', tags: ['organizer'], model: 'box' });
  await addFile('alice.carter', 'vase', 'Spiral vase_AD5M_PLA.gcode', { folder: 'Decor', tags: ['vase', 'pla'], print: { shape: 'vase', grams: 62.4, min: 215 } });
  await addFile('admin', 'hex', 'Hexagonal pen holder_AD5M_PLA.gcode', { folder: 'Office', tags: ['organizer'], print: { shape: 'hex', grams: 48.1, min: 160 } });
  await addFile('ben.walker', 'gear', '12-tooth gear_AD5M_PETG.gcode', { folder: 'Parts', tags: ['mechanical', 'petg'], print: { shape: 'gear', grams: 21.7, min: 75, material: 'PETG', color: '#252525' } });
  await addFile('admin', 'benchy', 'benchy_two_colors_KobraX.gcode', { folder: 'Calibration', tags: ['test', 'multicolor'], print: { shape: 'cone', grams: 18.6, min: 70, printer: 'kobrax', weights: [12.4, 6.2] } });
  await addFile('admin', 'box', 'Storage box_KobraX_PLA.gcode', { folder: 'Office', tags: ['organizer'], print: { shape: 'box', grams: 73.5, min: 245, printer: 'kobrax', color: '#9EA6B4' } });
  await addFile('frank.hughes', 'hookModel', 'Wall hook.stl', { tags: ['home'], model: 'cone' });
  await event('Alice shared the folder Decor with everyone.', () => put('alice.carter', '/api/library/folders/shares', { folder: 'Decor', everyone: 'use', users: {} }));
  await event('Ben let Alice add versions to “12-tooth gear.stl” and let Admin use it.', () => put('ben.walker', `/api/library/${files.gearModel.id}/shares`, { users: { [ids['alice.carter']]: 'edit', [ids.admin]: 'use' } }));

  await at(4, 12);
  await plan('admin', 'rails', 'ad5m', 'Lubricate the linear rails', 'every 30 days', { notes: 'Clean with isopropyl alcohol, then apply light oil.', date: date(10), rrule: 'FREQ=DAILY;INTERVAL=30' });
  await plan('admin', 'nozzle', 'ad5m', 'Replace the 0.4 mm nozzle', 'every 40 printing hours', { notes: 'Check for wear after PETG.', hoursEvery: 40 });
  await plan('ben.walker', 'belts', 'kobrax', 'Check the belt tension', 'every 2 weeks', { date: date(14), rrule: 'FREQ=WEEKLY;INTERVAL=2' });
  await plan('ben.walker', 'path', 'kobrax', 'Clean the filament path', 'every 60 days', { notes: 'Blow out the 4-color hub.', date: date(62), rrule: 'FREQ=DAILY;INTERVAL=60' });
  await plan('admin', 'tube', 'kobrax', 'Replace the PTFE tube', 'every 60 printing hours', { hoursEvery: 60 });
  await plan('alice.carter', 'level', 'ad5m', 'Level the bed', '10 days after each time it’s done', { date: date(12), rrule: 'FREQ=DAILY;INTERVAL=10', mode: 'completion' });
  await plan('alice.carter', 'lens', 'kobrax', 'Dust the camera lens', 'once', { date: date(20) });
});

chapter('The first prints', async () => {
  await at(5, 12);
  let p = await finish(await start('admin', { file: 'benchy' }, [1, 0]));
  await madeFor('admin', p, 'admin', 'Calibration of the two colors');
  await close(p);

  await at(6, 10);
  await ask('chloe.morgan', 'headphones', 'Headphone stand', { file: 'headphone_stand.gcode', notes: 'Any color that is loaded is fine.', shape: 'cone', grams: 54.2, min: 185 });
  await at(6, 11);
  await approve('ben.walker', 'headphones', { kwh: '0.31' });
  await deliver('ben.walker', 'headphones', [0]);

  await at(8, 13);
  p = await finish(await start('alice.carter', { file: 'vase' }));
  await madeFor('alice.carter', p, 'alice.carter', 'A vase for the living room');
  await close(p);

  await at(9, 14);
  await spend('admin', { category: 'energy', text: 'Workshop electricity, first bill', cents: 4380 });

  await at(10, 17);
  await maintain('alice.carter', 'rails', { notes: 'Cleaned and oiled the X and Y rails.', parts: [{ name: 'Light machine oil, 100 ml', quantity: 1, unitCents: 890 }], share: { category: 'preventive', paidBy: 'alice.carter' } });

  await at(11, 9);
  await ask('daniel.reed', 'keychains', 'Event keychains (x6)', { file: 'keychains_x6.gcode', notes: 'Six of them, for Friday.', shape: 'star', grams: 27.8, min: 95, printer: 'kobrax', color: '#F1F0ED' });
  await at(11, 10);
  await approve('alice.carter', 'keychains', { kwh: '0.16' });
  p = await deliver('alice.carter', 'keychains', [0], { charge: false, reason: 'The workshop’s treat for the event' });
  await event('Admin noted 6 pieces on the plate of “Event keychains (x6)”.', () => patch('admin', `/api/jobs/${p.id}`, { quantity: 6, notes: 'Handed to Daniel' }));

  await at(12, 16);
  await maintain('alice.carter', 'level', { notes: 'Front left corner was 0.1 mm low.' });
});

chapter('PETG week', async () => {
  await at(13, 9);
  await buy('ben.walker', 'petg', { location: 'Dry box 1', lot: 'V0091', paid: { 'ben.walker': 1439, 'alice.carter': 960 } });
  await load('ben.walker', 'ad5m', 0, 'petg');
  await event('Ben preheated the Adventurer 5M to 240 °C and the bed to 75 °C.', async () => {
    await post('ben.walker', '/api/printers/ad5m/control', { action: 'temp', heater: 'nozzle', target: 240 });
    await post('ben.walker', '/api/printers/ad5m/control', { action: 'temp', heater: 'bed', target: 75 });
  });
  await event('Ben homed the Adventurer 5M.', () => post('ben.walker', '/api/printers/ad5m/control', { action: 'home', axes: 'xyz' }));
  let p = await finish(await start('ben.walker', { file: 'gear' }));
  await event('Ben turned off the heaters of the Adventurer 5M.', async () => {
    for (const heater of ['nozzle', 'bed']) await post('ben.walker', '/api/printers/ad5m/control', { action: 'temp', heater, target: 0 });
  });
  await madeFor('ben.walker', p, 'ben.walker', 'Spare gear for the drill press');
  await close(p);

  await at(14, 9);
  await maintain('ben.walker', 'belts', { notes: 'The Y belt was slightly loose. Tightened it.' });
  await ask('ben.walker', 'motor', 'Stepper motor mount', { file: 'nema17_mount.gcode', shape: 'box', grams: 66.9, min: 230, material: 'PETG', color: '#252525' });
  await at(14, 10);
  await approve('admin', 'motor', { kwh: '0.42' });
  p = await stop('admin', await start('admin', { request: 'motor' }, [0], 58), 58, 'it came loose from the bed');
  await event('Admin marked that print of “Stepper motor mount” as failed.', () => patch('admin', `/api/jobs/${p.id}`, { outcome: 'failed', notes: 'Came loose from the bed halfway through' }));
  await settleStopped('admin', p);
  await close(p, { charge: false, reason: 'The bed was dirty, so nobody pays for this one' });
  await at(15, 9);
  await enqueue('motor');
  await deliver('admin', 'motor', [0]);

  await at(16, 10);
  await event('Frank left the workshop. Admin deleted the account and moved its files to Alice.', async () => {
    await call('admin', 'DELETE', `/api/users/${ids['frank.hughes']}`, { library: 'transfer', to: ids['alice.carter'] });
    delete sessions['frank.hughes'];
  });
});

chapter('More people, more rolls', async () => {
  await at(17, 9);
  await buy('chloe.morgan', 'blue', { location: 'Shelf A', lot: 'A2611-02', paid: { 'chloe.morgan': 2499 } });
  await buy('alice.carter', 'green', { grams: 640, price: 1999, location: 'Shelf A', lot: 'V0107', paid: { 'alice.carter': 1279 } });
  await ask('chloe.morgan', 'drawer', 'Drawer organizer', { file: 'drawer_organizer.gcode', shape: 'box', grams: 88.3, min: 290, printer: 'kobrax', color: '#9EA6B4' });
  await at(17, 11);
  await approve('alice.carter', 'drawer', { slots: [3], kwh: '0.48' });
  let p = await start('alice.carter', { request: 'drawer' }, [3], 45);
  await event('Alice paused “Drawer organizer” at 45% to remove a loose strand.', () => post('alice.carter', '/api/printers/kobrax/pause'));
  await wait(12);
  await event('Alice resumed “Drawer organizer” 12 minutes later.', () => post('alice.carter', '/api/printers/kobrax/resume'));
  p = await finish(p);
  await close(p, { creditor: 'alice.carter' });

  await at(18, 13);
  await spend('alice.carter', { category: 'upgrade', text: 'Extra textured PEI plate', cents: 3900, printer: 'kobrax' });
  await at(19, 14);
  const sale = key();
  await event('Admin sold a quarter of Admin’s share of the Kobra X to Chloe for $90.00, in 4 monthly installments.', async () => {
    const { revision } = (await get('admin', '/api/printer-assets')).assets.find((a) => a.id === 'kobrax');
    await post('admin', '/api/asset-transfers', { action: 'transfer', id: sale, kind: 'printer', asset: 'kobrax', seller: ids.admin, buyer: ids['chloe.morgan'], quantity: 2500, revision, effective: date(19), mode: 'installments', cents: 9000, count: 4, firstDue: date(20) });
  });
  await at(20, 16);
  await event('Chloe paid Admin the first installment of the Kobra X, $22.50.', () => post('admin', '/api/asset-transfers', { action: 'pay', id: sale, number: 1 }));
  await event('Alice cancelled the plan “Dust the camera lens”: it’s part of cleaning the filament path now.', async () => {
    const { revision } = await get('alice.carter', `/api/maintenance/plans/${plans.lens.id}`);
    await post('alice.carter', `/api/maintenance/plans/${plans.lens.id}/archive`, { revision });
  });

  await at(21, 12);
  await load('admin', 'ad5m', 0, 'orange');
  p = await finish(await start('admin', { file: 'hex' }));
  await madeFor('admin', p, 'admin', 'For the front desk');
  await close(p);
  await at(22, 9);
  await pay('ben.walker', 'admin', 1095, 'Share of the first electricity bill');
  await maintain('alice.carter', 'level', { notes: 'Still level. Nothing to adjust.' });
  await at(23, 9);
  await ask('alice.carter', 'cake', 'Cake topper', { file: 'cake_topper.gcode', notes: 'Pink, please!', shape: 'star', grams: 31.5, min: 110, printer: 'kobrax', color: '#EF60A3' });
  await at(23, 10);
  await approve('admin', 'cake', { slots: [1] });
  await deliver('admin', 'cake', [1]);
});

chapter('Requests that took more than one try', async () => {
  await at(25, 12);
  await ask('daniel.reed', 'trophy', 'Trophy replica', { file: 'trophy_v1.gcode', shape: 'vase', grams: 240.5, min: 780, printer: 'kobrax', color: '#9EA6B4' });
  await at(25, 15);
  await reject('alice.carter', 'trophy', 'It uses too much filament. Could you scale it down to 50%?');
  await at(26, 12);
  await revise('trophy', 'Scaled down to 50%', { file: 'trophy_v2.gcode', shape: 'vase', grams: 58.7, min: 200, printer: 'kobrax', color: '#9EA6B4' });
  await at(26, 14);
  await approve('alice.carter', 'trophy', { slots: [3], kwh: '0.33', reason: 'Much better!' });
  await deliver('alice.carter', 'trophy', [3], { charge: false, reason: 'A gift from the group' });

  await at(28, 9);
  await maintain('ben.walker', 'belts', { notes: 'No slack.' });
  await at(28, 15);
  await addVersion('ben.walker', 'gearModel', 'gear', 1.05, 'Center hole widened for a 5 mm shaft');
  await addVersion('alice.carter', 'gearModel', 'gear', 1.2, 'Larger version for the drill press');
  await event('Ben went back to version 2 of “12-tooth gear.stl”, which became version 4.', async () => {
    await post('ben.walker', `/api/library/${files.gearModel.id}/versions/2/restore`, { base: files.gearModel.version });
    files.gearModel.version += 1;
  });
  await event('Ben pinned version 1 of “12-tooth gear.stl” so its file is kept.', () => put('ben.walker', `/api/library/${files.gearModel.id}/versions/1/pin`, { pinned: true }));

  await at(29, 10);
  await ask('chloe.morgan', 'wreath', 'Door ornament', { file: 'door_ornament.gcode', shape: 'star', grams: 40.2, min: 140 });
  await at(29, 14);
  await event('Chloe cancelled “Door ornament” before anyone reviewed it.', async () => update('wreath', await post('chloe.morgan', `/api/print-requests/${requests.wreath.id}/cancel`, { version: 1 })));
});

chapter('Keeping the printers healthy', async () => {
  await at(30, 9);
  await maintain('ben.walker', 'nozzle', { notes: 'Fitted a new brass nozzle and calibrated the Z offset.', parts: [{ name: 'Brass nozzle, 0.4 mm', quantity: 2, unitCents: 450 }], extraCents: 300, share: { category: 'part', paidBy: 'ben.walker' } });
  await at(31, 12);
  await repair('alice.carter', 'kobrax', 'Unclog the extruder', { notes: 'Leftover matte PLA in the hotend. A cold pull cleared it.' });
  const fan = await repair('admin', 'ad5m', 'Replace the part cooling fan', { notes: 'The old fan was noisy.', parts: [{ name: '5015 fan, 24 V', quantity: 1, unitCents: 1150 }] });
  await event('Admin attached a photo of the fan to that repair.', () => upload('admin', `/api/maintenance/records/${fan.id}/files?name=fan.png`, picture('gear', '#252525'), 'image/png'));
  const twice = await repair('admin', 'ad5m', 'Replace the part cooling fan', {});
  await event('Admin undid the second record of that repair: it had been saved twice.', () => post('admin', `/api/maintenance/records/${twice.id}/void`, { reason: 'Saved twice' }));
  await event('Admin corrected the price of the fan from $11.50 to $12.50.', () => patch('admin', `/api/maintenance/records/${fan.id}`, { parts: [{ name: '5015 fan, 24 V', quantity: 1, unitCents: 1250 }] }));
  await event('Admin added 2.5 hours to the meter of the Kobra X for prints made from its own screen.', () => post('admin', '/api/maintenance/meter/kobrax', { kind: 'adjustment', hours: 2.5, reason: 'Prints started on the printer’s own screen' }));

  await at(32, 12);
  await event('Admin created the expense category Workshop supplies.', () => post('admin', '/api/expense-categories', { action: 'create', name: 'Workshop supplies', scopes: [] }));
  await spend('ben.walker', { category: 'tools', text: 'Flush cutters and a spatula', cents: 1840 });
  await spend('admin', { category: 'Workshop supplies', text: 'Isopropyl alcohol and wipes', cents: 1260, paidBy: 'chloe.morgan' });
  await at(33, 16);
  await maintain('alice.carter', 'level', { notes: 'Leveled again after the nozzle change.' });
});

chapter('Flexible parts and shared costs', async () => {
  await at(34, 9);
  await buy('admin', 'tpu', { grams: 730, price: 3499, location: 'Dry box 1', lot: 'P5520', comment: 'Dry for 6 h at 50 °C before use', paid: { admin: 2554 } });
  await load('admin', 'ad5m', 0, 'tpu');
  await ask('chloe.morgan', 'phonecase', 'Soft phone case', { file: 'phone_case_tpu.gcode', notes: 'Flexible, please.', shape: 'box', grams: 33.4, min: 175, material: 'TPU', color: '#D32F2F' });
  await at(34, 10);
  await approve('admin', 'phonecase', { kwh: '0.27' });
  await deliver('admin', 'phonecase', [0]);
  await load('admin', 'ad5m', 0, 'orange');

  await at(35, 12);
  const wrong = await spend('admin', { category: 'shipping', text: 'Filament shipping (wrong amount)', cents: 9900 });
  await at(35, 13);
  await event('Admin reversed that expense: the amount was typed wrong.', async () => {
    for (const share of wrong.shares) await post('admin', '/api/financial-entries', { requestId: key(), userId: share.userId, kind: 'reversal', originalId: `expense:${wrong.id}`, description: 'Reversal: the amount was typed wrong' });
  });
  await spend('admin', { category: 'shipping', text: 'Filament shipping', cents: 990 });
  await at(36, 12);
  await spend('admin', { category: 'energy', text: 'Workshop electricity, second bill', cents: 5120 });
  await chipIn('chloe.morgan', 'white', 600);
  await event('Chloe gave Alice 250 g of the Ocean Blue PLA roll.', () =>
    post('admin', '/api/asset-transfers', { action: 'transfer', id: key(), kind: 'spool', asset: String(rolls.blue.id), seller: ids['chloe.morgan'], buyer: ids['alice.carter'], quantity: 250000, revision: 0, effective: date(36), mode: 'gift', cents: 0 }));
  await event('Alice sold Ben 200 g of the Leaf Green PLA roll for $4.00, paid on the spot.', () =>
    post('admin', '/api/asset-transfers', { action: 'transfer', id: key(), kind: 'spool', asset: String(rolls.green.id), seller: ids['alice.carter'], buyer: ids['ben.walker'], quantity: 200000, revision: 0, effective: date(36), mode: 'paid', cents: 400 }));

  await at(37, 9);
  await ask('chloe.morgan', 'plant', 'Succulent pot', { file: 'succulent_pot.gcode', shape: 'vase', grams: 45.6, min: 150 });
  await at(37, 10);
  await approve('ben.walker', 'plant', { kwh: '0.25' });
  await deliver('ben.walker', 'plant', [0]);

  await at(39, 9);
  await ask('ben.walker', 'remote', 'Remote control cover', { file: 'remote_cover.gcode', shape: 'hex', grams: 37.2, min: 130, printer: 'kobrax', color: '#F1F0ED' });
  await at(39, 10);
  await approve('alice.carter', 'remote', { kwh: '0.21' });
  const p = await stop('alice.carter', await start('alice.carter', { request: 'remote' }, [0], 34), 34, 'Ben spotted the wrong button layout');
  await settleStopped('alice.carter', p);
  await close(p, { reason: 'Ben pays for the filament used so far' });
  await at(40, 9);
  await pay('alice.carter', 'admin', 2000, 'Partial settlement');
});

chapter('Automations and everyday use', async () => {
  await at(41, 10);
  await event('Admin connected the Adventurer 5M’s smart plug and a “Workshop lights” button to Home Assistant.', async () => {
    // A reserved name that never resolves, so the buttons can't reach a real device.
    const webhook = (id) => ({ via: 'webhook', target: `http://homeassistant.invalid:8123/api/webhook/${id}` });
    await put('admin', '/api/home-assistant/actions', { power: { ad5m: { ...webhook('ad5m-power'), state: { via: 'webhook' } } }, automations: [{ name: 'Workshop lights', printer: 'ad5m', ...webhook('workshop-lights') }] });
  });
  await event('Home Assistant reported that the Adventurer 5M’s plug is on.', async () => {
    const { token } = (await get('admin', '/api/home-assistant/actions')).power.ad5m.state;
    await post('admin', `/api/hooks/power/${token}`, { state: 'on' });
  });
  await event('Ben switched off the light of the Kobra X.', () => post('ben.walker', '/api/printers/kobrax/light', { on: false }));

  await at(42, 9);
  await maintain('ben.walker', 'belts', { notes: 'Both belts are fine.' });
  const p = await start('admin', { file: 'box' }, [3], 20);
  await event('Admin switched “Storage box_KobraX_PLA.gcode” to Sport speed.', () => post('admin', '/api/printers/kobrax/control', { action: 'speed', value: 3 }));
  const box = await finish(p);
  await madeFor('admin', box, 'alice.carter', 'Alice asked for it in the group chat');
  await close(box);

  await at(43, 11);
  await event('Admin logged 2 plates of wall hooks, 8 pieces each, printed before the hub was watching.', () => post('admin', '/api/jobs', { file: 'Wall hooks', printerId: 'ad5m', plates: 2, quantity: 8, hours: 1.5, date: `${date(43)}T08:00:00Z` }));
  await event('Alice renamed the folder Decor/Lamps to Decor/Lighting.', () => patch('alice.carter', '/api/library/folders', { from: 'Decor/Lamps', to: 'Decor/Lighting' }));
  await event('Alice renamed “Wall hook.stl” to “Sturdy wall hook.stl” and moved it to the folder Home.', () => patch('alice.carter', `/api/library/${files.hookModel.id}`, { name: 'Sturdy wall hook.stl', folder: 'Home' }));

  await at(44, 9);
  await event('Alice requested “Vase for the lobby” with the file “Spiral vase_AD5M_PLA.gcode” from the library.', async () => {
    const item = await post('alice.carter', '/api/print-requests', { title: 'Vase for the lobby', notes: '', libraryId: files.vase.id, libraryVersion: 1 });
    requests.lobby = { ...item, title: 'Vase for the lobby', file: files.vase.name, who: 'alice.carter', print: { grams: 62.4, min: 215 } };
  });
  await at(44, 10);
  await approve('admin', 'lobby', { kwh: '0.36' });
  await event('Alice took “Vase for the lobby” out of the queue: the lobby is being painted.', async () => {
    const { revision } = await get('alice.carter', '/api/print-requests/queue');
    await post('alice.carter', `/api/print-requests/${requests.lobby.id}/withdraw`, { version: requests.lobby.version, revision });
  });

  await at(45, 10);
  await buy('alice.carter', 'pink2', { filament: 'pink', location: 'Shelf A', lot: 'A2612-05', paid: { 'alice.carter': 2799 } });
  await buy('ben.walker', 'abs', { grams: 415, price: 2299, location: 'Shelf B', lot: 'V0066', paid: { 'ben.walker': 954 } });
  await buy('admin', 'oldOrange', { filament: 'orange', grams: 0, location: 'Shelf B', lot: 'P7410', comment: 'Kept for the label' });
  await event('Admin archived the empty Sunset Orange PLA roll.', () => spoolman('PATCH', `/spool/${rolls.oldOrange.id}`, { archived: true }));
  await event('Alice signed in from a phone.', async () => { const phone = await signIn('alice.carter', { ip: '192.168.1.77', userAgent: PHONE }); await answer(await phone.post('/api/auth/logout', { data: {} }), 'phone signs out'); });
});

chapter('A busy last week', async () => {
  await at(48, 9);
  await ask('alice.carter', 'favors', 'Party favors (x4)', { file: 'party_favors_x4.gcode', shape: 'star', grams: 52.4, min: 180 });
  await at(48, 10);
  await approve('ben.walker', 'favors', { kwh: '0.30' });
  await deliver('ben.walker', 'favors', [0]);
  await at(49, 9);
  await event('Admin asked Chloe for the second installment, and Chloe’s payment of $22.50 was recorded.', async () => {
    const { id } = (await rows("SELECT id FROM asset_transfers WHERE mode = 'installments'"))[0];
    await post('admin', '/api/asset-transfers', { action: 'pay', id, number: 2 });
  });

  // Two people ask for the same file; it's printed once on day 52, without saying for whom.
  const coaster = { shape: 'hex', grams: 26.4, min: 90 };
  await at(50, 12);
  await ask('chloe.morgan', 'livingCoaster', 'Coaster for the living room', { file: 'coaster.gcode', ...coaster });
  await ask('ben.walker', 'workshopCoaster', 'Workshop coaster', { file: 'coaster.gcode', ...coaster });
  await approve('admin', 'livingCoaster', { kwh: '0.15', enqueue: false });
  await approve('admin', 'workshopCoaster', { kwh: '0.15', enqueue: false });

  await at(51, 9);
  await ask('chloe.morgan', 'star', 'Star for the window', { file: 'window_star.gcode', shape: 'star', grams: 34.9, min: 120, printer: 'kobrax', color: '#F1F0ED' });
  await at(51, 10);
  await approve('admin', 'star', { kwh: '0.20' });
  await deliver('admin', 'star', [0], null); // left for someone to close
  await at(52, 9);
  await event('Emma signed in after a month away and looked at the printers.', () => get('emma.stone', '/api/printers'));
  await at(52, 12);
  await finish(await start('alice.carter', { file: 'vase' })); // left without saying who it was for
  await at(52, 17);
  await addFile('alice.carter', 'coaster', 'coaster.gcode', { folder: 'Decor', tags: ['pla'], print: coaster });
  await finish(await start('alice.carter', { file: 'coaster' })); // could be for either request

  await at(54, 10);
  await ask('chloe.morgan', 'phone', 'Phone stand', { file: 'phone_stand_v2.gcode', shape: 'cone', grams: 29.4, min: 100 });
  await ask('daniel.reed', 'board', 'Board game pieces', { file: 'board_game_pieces.gcode', notes: 'Gray is fine.', shape: 'hex', grams: 41.8, min: 145, printer: 'kobrax', color: '#9EA6B4' });
  await ask('alice.carter', 'candle', 'Candle holder', { file: 'candle_holder.gcode', notes: 'I need it by the weekend.', shape: 'vase', grams: 38.3, min: 125, printer: 'kobrax', color: '#F1F0ED' });
  await at(54, 14);
  await approve('admin', 'phone', { kwh: '0.17' });
  await approve('admin', 'board', { slots: [3], kwh: '0.24' });
  await approve('ben.walker', 'candle', { kwh: '0.21' });
  await event('Admin moved “Candle holder” to the front of the queue: it’s needed by the weekend.', async () => {
    const { revision, items } = await get('admin', '/api/print-requests/queue');
    const first = requests.candle.id;
    await put('admin', '/api/print-requests/queue', { revision, order: [first, ...items.map((i) => i.id).filter((id) => id !== first)], reason: 'It’s needed by the weekend' });
  });

  await at(55, 9);
  await ask('ben.walker', 'electrical', 'Electrical box lid', { file: 'box_lid.gcode', shape: 'box', grams: 35.1, min: 115 });
  await approve('alice.carter', 'electrical', { enqueue: false, reason: 'Approved. Put it in the queue whenever you like.' });
  await at(55, 14);
  await event('Ben skipped this week’s “Check the belt tension”: the printer will be busy.', async () => {
    const { revision } = await get('ben.walker', `/api/maintenance/plans/${plans.belts.id}`);
    await post('ben.walker', `/api/maintenance/plans/${plans.belts.id}/skip`, { requestId: key(), revision, notes: 'The printer is busy, so this waits for the next date.' });
  });
  await at(55, 16);
  await ask('chloe.morgan', 'dragon', 'Dragon miniature', { file: 'dragon_miniature.gcode', notes: 'With tree supports, if possible.', shape: 'cone', grams: 22.6, min: 165, printer: 'kobrax', color: '#EF60A3' });
  await at(55, 17);
  await ask('daniel.reed', 'hose', 'Garden hose adapter', { file: 'hose_adapter.gcode', shape: 'gear', grams: 19.3, min: 70, printer: 'kobrax', color: '#F1F0ED' });

  await at(55, 19);
  await event('Ben read every notification.', async () => {
    const { items } = await get('ben.walker', '/api/notifications');
    await post('ben.walker', '/api/notifications/seen', { items: items.map(({ id, at: time }) => ({ id, at: time })) });
  });
  await event('Admin put off reviewing “Dragon miniature” for two days.', async () => {
    const { items } = await get('admin', '/api/notifications');
    const found = items.find((n) => n.type === 'request.review' && n.params.title === 'Dragon miniature');
    await post('admin', `/api/notifications/${found.id}`, { action: 'snooze', until: dayStart(57) + 19 * 36e5 });
  });
});

test('Finishing touches', async () => {
  // Spoolman stamps with real time: put its dates where the story has them.
  for (const u of await rows("SELECT spool_id id, MIN(updated_at) first, MAX(updated_at) last FROM spool_debits WHERE status = 'applied' GROUP BY spool_id"))
    await spoolman('PATCH', `/spool/${u.id}`, { first_used: new Date(u.first).toISOString(), last_used: new Date(u.last).toISOString() });
  fs.writeFileSync(process.env.SPOOLMAN_DATES, JSON.stringify({ catalog: dayStart(2) + 9 * 36e5, spools: Object.values(rolls).map(({ id, bought }) => [id, bought]) }));

  const { now } = await control('clock', {});
  expect(now, 'the story ends before today').toBeLessThan(dayStart(56));
  const { text, hash } = await snapshot();
  fs.writeFileSync(process.env.SNAPSHOT_FILE, text);
  expect(text, 'the data is in English').not.toMatch(/Impress(ão|ora)|Manuten|Peça|Energia|Ferramenta/);
  const events = writeStory(process.env.STORY_FILE || path.join(__dirname, '../../docs/demo-story.md'));
  console.log(`\n${events} events. Data fingerprint: ${hash}`);
  for (const who of Object.keys(sessions)) await post(who, '/api/auth/logout');
});
