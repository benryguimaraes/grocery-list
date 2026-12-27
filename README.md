# Groceries

A grocery list and recipe app for an iPhone Home Screen. Plain HTML, CSS and JavaScript, with no server or build step. Lists, recipes and photos stay on the phone.

## Install

1. In this repository, open **Settings → Pages**, choose **Deploy from a branch**, then `main` and `/ (root)`.
2. Open the address it gives you in Safari on the iPhone.
3. Tap **Share → Add to Home Screen**, and use the app from there. Safari keeps its own separate data.

## Change the app

After changing any app file, raise `VERSION` in `sw.js`, or phones will keep the old copy. New files also need adding to `FILES` there. `prices.json` needs neither.

    npm start        # http://localhost:8080
    npm test         # logic, import and price file
    npm run e2e      # browser test, needs Playwright

## Prices

`prices.json` holds typical Australian supermarket prices. A `source` of `estimate` means the price is a starting guess that hasn't been checked.

- `sold: "kg"`: loose, priced per kg. `eachG` is the weight of one.
- `sold: "pack"`: priced per pack of `packQty` `packUnit`. A blank unit means items.
- `cupG`: grams in a 250 ml cup.

To update prices, change only `price`, `source` (a web address) and `checked`, plus the file's `updated` date. A price may change only if it moved by more than 5% and at most 50%. Ignore specials. Then check it against the previous copy:

    git show HEAD:prices.json > /tmp/old-prices.json
    npm run check-prices -- prices.json /tmp/old-prices.json
