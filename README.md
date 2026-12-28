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

- `section`: where the app puts the item. `aliases` are other names for it, also used for suggestions.
- `sold: "kg"`: loose, priced per kg. `eachG` is the weight of one.
- `sold: "pack"`: priced per pack of `packQty` `packUnit`. A blank unit means items.
- `cupG`: grams in a 250 ml cup.

Prices with a web source come from the staple pages of [Weekly Shop](https://weeklyshop.au), which records Coles and Woolworths prices each Wednesday.

### Updating prices

1. Look only at items whose `source` is a web address, and open that page. Wait a second or two between pages, and stop if the site's `robots.txt` no longer allows `/prices/` or `/cheapest/`. Skip items whose source is a `/specials/` page: that list changes weekly, so they can't be checked again there.
2. In the table "Exact packs and a common unit basis", take the Coles and Woolworths products with the same pack size (or the per-kg price for loose items; `Garlic` is per 60 g bulb; for `Milk`, use the 2 L fresh milk table). Skip Aldi. For a brand-name item, match the brand, product and pack size; on `/cheapest/` pages, find it by name. If it is no longer listed, leave it alone.
3. Use the regular price, never a special. If a product is on special, use its "recorded regular" price or the latest non-special price in the page's history. Skip prices last checked more than 60 days ago.
4. The new price is the average of the two stores, or the one that is available, rounded to 5 cents. For a brand-name item, if one store is at least 20% cheaper than the other, that is probably a special the site has not marked: use the higher price.
5. Change it only if it moved by more than 5% and at most 50%. Leave larger moves alone and report them.
6. Change only `price` and `checked` (the date the site checked it), plus the file's `updated` date. If nothing moved, change nothing.

Then check it against the previous copy:

    git show HEAD:prices.json > /tmp/old-prices.json
    npm run check-prices -- prices.json /tmp/old-prices.json
