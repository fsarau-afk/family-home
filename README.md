# Family Home

Shared chores + grocery list for the family. Installable on phones (Add to Home Screen).

- `config.js`: Firebase web config goes here (not secret). `null` = demo mode (this phone only).
- `firestore.rules`: paste into Firebase console > Firestore > Rules.
- Data lives at `families/{familyCode}/{chores|groceries|log}`.
