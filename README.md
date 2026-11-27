# ქულა: ფეხბურთის სკორები

## ტელეფონიდან გაშვება (Replit)
1. გახსენი replit.com (ბრაუზერში ან აპში) და შექმენი **Node.js** პროექტი.
2. ატვირთე ამ არქივის ფაილები: `server.js`, `mock.js`, `package.json`, `public/` საქაღალდე.
3. **Secrets** განყოფილებაში დაამატე: სახელი `API_FOOTBALL_KEY`, მნიშვნელობა შენი გასაღები.
   (გასაღები არასდროს ჩაწერო კოდში ან საჯარო ფაილში.)
4. დააჭირე **Run**. გაიხსნება ბმული.
5. ბმული გახსენი Chrome-ში → მენიუ ⋮ → **Install app** / **Add to Home screen**.

Secrets-ის გარეშე ჩაირთვება დემო რეჟიმი.

## კომპიუტერიდან
`npm install`, `.env.example`-დან გააკეთე `.env`, მერე `npm run start:local`.

## API
`/api/matches?date=YYYY-MM-DD`, `/api/matches/:id`, `/api/matches/:id/form`, `/api/standings/:leagueId`, `/api/stream` (SSE).
