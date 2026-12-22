# Family Home

Shared chores + grocery list for the family. Installable on phones (Add to Home Screen).

- `config.js`: Firebase web config goes here (not secret). `null` = demo mode (this phone only).
- `firestore.rules`: paste into Firebase console > Firestore > Rules.
- Data lives at `families/{familyCode}/{chores|groceries|log}`.

## Livre de recettes

`recettes/` is a separate installable app, served at `/family-home/recettes/`. Recipes are in `recettes/recettes.json`, photos in `recettes/photos/`. It does not use Firebase.
