## Ingredient stock

What each location has of every ingredient, taken down by what is sold.

- A recipe says what one sold product, or one variation, uses. `POST /api/sync` reads the completed orders of HitPay since the last time, page by page, and takes their recipes from the stock. Pages call it when the app opens. An order counts once (`synced_orders`), and a canceled one gives back.
- Stock changes only through `take` and `give` in `backend/src/lib/stock.ts`, which write the movement, the level and the batch together. A count adds the difference. Received stock has an expiry day; the oldest is used first.
- `manage`: change ingredients, recipes and settings. Everyone receives, counts and logs waste.
