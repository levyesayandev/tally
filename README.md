# Tally

Share expenses with friends and see who owes whom. A personal, Splitwise-style web app that works on phones and computers.

- Groups, friends, and direct expenses between friends
- Split equally, by amounts, percent, shares, plus/minus, or item by item; one or several payers
- Add an expense by voice: "Dinner 60, I paid. Ben owes 25, Cara 15 and the rest is mine" fills in the form (English)
- Scan a receipt: a new photo or a picture you have becomes a list of items, you mark who had what, and tax, tip and fees are shared in proportion
- Many currencies, with optional conversion at daily rates
- Settle up, simplify debts, reminders you share in any chat
- Comments, change history, activity feed, restore deleted expenses and groups
- Insights: spending over time, by category, group and person, compared with the period before. Uncheck any category or single expense and every number follows
- Search, CSV export, JSON backup
- Friends can be added by name only, and take over their history later through an invite link
- Installs on the home screen and shows your last loaded data offline

The website is static (GitHub Pages). Accounts and data live in a free [Supabase](https://supabase.com) project.

## Put it online

### 1. Database (Supabase)

1. Create a free project at [supabase.com](https://supabase.com/dashboard). Pick a region near you.
2. In [`supabase/config.jsonc`](supabase/config.jsonc), set `site_url` and `additional_redirect_urls` to your site's address, usually `https://YOUR-NAME.github.io/REPOSITORY/`.
3. Connect and set up the project. The project ref is in its dashboard address.

   ```bash
   npm install
   npx supabase login
   npx supabase link --project-ref YOUR-PROJECT-REF
   npx supabase db push       # creates the tables and functions
   npx supabase config push   # sign-in settings; shows the changes and asks first
   ```
4. Copy the **Project URL** and the **publishable** key (API settings). Never use the secret key here.

Email confirmation is off in these settings, because Supabase's built-in mailer only delivers to your own team and friends could not finish signing up. To turn it on, connect your own mail server first.

**Voice and receipts (optional).** Spoken sentences and photos are read by Google Gemini, through two small functions that keep the key secret. Without them, voice still works with a simpler reading on the device.

1. Create a free key in [Google AI Studio](https://aistudio.google.com/apikey), in a project without billing so that it can never cost anything.
2. In Supabase, open [Edge Functions → Secrets](https://supabase.com/dashboard/project/_/functions/secrets) and add it as `GEMINI_API_KEY`. Never put it in this repository.
3. Run `npx supabase functions deploy`.

Google gets the photo, or the spoken words with the first names of the people in the group. On the free tier it may use them to improve its products, and people may review them. Its terms also ask for a paid key when an app is offered to people in the EEA, Switzerland or the UK, and for users to be 18 or older. The app says so on both screens, and doesn't keep photos or recordings. Each person can use the two 60 times a day, and everyone together 400 (`supabase/migrations`). To use another Gemini model, add a `GEMINI_MODEL` secret.

### 2. Website (GitHub Pages)

1. Push this folder to a GitHub repository with a `main` branch. On GitHub's free plan the repository has to be public. It contains no secrets.
2. In the repository, **Settings → Pages → Source**: choose **GitHub Actions**.
3. **Settings → Secrets and variables → Actions → Variables**: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`.
4. **Actions → Deploy to GitHub Pages → Run workflow**. The address appears when it finishes, usually `https://YOUR-NAME.github.io/REPOSITORY/`.

Every later push to `main` runs the tests and updates the site. Database changes are separate: add a file with `npx supabase migration new NAME`, then run `npx supabase db push`.

### Good to know

- **Install it:** open the site on your phone, then *Share → Add to Home Screen* (iPhone) or *Install app* (Android).
- **Free projects pause after about a week without use.** Nothing is lost: press **Restore** in the Supabase dashboard.
- **Backups:** the free plan has no automatic ones. Use *Account → Download a full backup* now and then.
- **Forgotten passwords:** reset emails only reach friends if you connect an SMTP server.
- **Strangers:** anyone who finds the site can create an account, but sees only their own data. When all your friends are in, turn off **Allow new users to sign up** in Supabase.
- **Email is not proof of identity** while confirmation is off. Prefer invite links to adding people by email.

## Run it locally

Needs Node 22+ and Docker, and [Deno](https://deno.com) for voice and receipts. Without a key, a stand-in with fixed answers takes Google's place (`dev/fake-gemini.mjs`). To try the real reader, put `GEMINI_API_KEY=` and your key in `supabase/functions/.env`, which git ignores. `npm run test:db` needs the stand-in: start the backend with `STAND_IN=1 npm run db:start`.

```bash
npm install
npm run db:start   # local database; prints two lines for .env.local
npm run dev        # http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `npm test` | Money, split and balance tests |
| `npm run test:db` | Permissions and database tests, as several users (local database only) |
| `npm run db:seed` | Sample data; sign-in details are written to `dev/seed-login.json` |
| `npm run db:stop` | Stops the local database and erases its data |

## How it's built

React and TypeScript, built with Vite. Amounts are whole cents everywhere. The browser cannot touch database tables: it calls functions defined in `supabase/migrations`, and each one checks who is asking. Balances are worked out in `src/lib/balances.ts`, spoken sentences in `supabase/functions/read-speech` and `src/lib/speech.ts` (the simpler reading is in `src/lib/voice.ts`), and receipts in `supabase/functions/read-receipt` and `src/lib/receipt.ts`.
