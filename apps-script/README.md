# Tablet Inventory v2.15.0 — test, then go live

## A. Set up the TEST (live app is not touched)

1. Google Drive: open **2027 Tablets Inventory** > File > Make a copy. Name it `2027 Tablets Inventory TEST`.
2. In the copy: Extensions > Apps Script. Replace all of `Code.gs` with `apps-script/Code.gs` from this repo. Save.
3. Choose `setup` in the function list > Run > allow access. Then View > Logs shows the **first Admin PIN**.
4. In the copy's **Users** tab, set the real names, 6-digit PINs, Role (Admin / Tester / Counter) and Active (Yes / No).
5. Deploy > New deployment > type **Web app**, Execute as **Me**, Who has access **Anyone** > Deploy. Copy the URL that ends with `/exec`.
6. Open `https://wegatz.github.io/tablet-inventory-test/` on a tablet. Paste the `/exec` URL and your PIN.
   Other tablets: Settings > Team setup QR, scan it, then each person enters their own PIN.

## B. Test checklist

- [ ] Wrong PIN is refused. A user with Active = No is refused.
- [ ] Header shows name and role, e.g. "Cora (Counter)".
- [ ] Counter: can scan/count, set box, print a sticker. Test buttons are greyed out. No Import/Export.
- [ ] Tester: Pass all → "Tablet done. Print its sticker?" → prints one 70 × 37 mm sticker on a pre-cut piece.
- [ ] Fail Bluetooth (or power, battery, charging, camera, Wi-Fi, GPS) → UNSERVICEABLE, sticker says UNSERVICEABLE.
- [ ] Fail only Speaker → stays SERVICEABLE with "Minor issue: Speaker".
- [ ] Sheet copy: Counted By / Tested By show the PIN owner's name; Log tab shows each change with the role.
- [ ] Two tablets at the same time: one counts, the other tests the same tablet; both see the final result.
- [ ] Admin: Import CSV and Export CSV work. Summary tab shows Serviceable / Unserviceable counts.
- [ ] Printer: paper size 70 × 37 mm (custom), scale 100%, margins None. Adjust the size in the Print sticker window if the cut pieces differ.

## C. Go live (after the checklist passes)

1. Real **2027 Tablets Inventory** > Extensions > Apps Script: paste the same `Code.gs`, Save, Run `setup`.
2. Fill in the real **Users** tab (the test copy's Users tab can be copied over).
3. Deploy > **Manage deployments** > pencil (Edit) on the existing deployment > Version: **New version** > Deploy.
   Keep the same deployment so the URL in the app does not change.
4. Copy `tablet-inventory-test/` files into `tablet-inventory/` (set `SHEET_URL` back to the live URL, remove the TEST badge) and push.
5. On each tablet: reload the app once, then sign in with the personal PIN. The old team PIN no longer works.
