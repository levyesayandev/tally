# Tally

Share expenses with friends and see who owes whom. A personal, Splitwise-style web app that works on phones and computers.

- Groups, friends, and direct expenses between friends
- Split equally, by amounts, percent, shares, plus/minus, or item by item; one or several payers
- Many currencies, with optional conversion at daily rates
- Settle up, simplify debts, reminders you share in any chat
- Comments, change history, activity feed, restore deleted expenses and groups
- Charts and totals, search, CSV export, JSON backup
- Friends can be added by name only, and take over their history later through an invite link
- Installs on the home screen and shows your last loaded data offline

The website is static (GitHub Pages). Accounts and data live in a free [Supabase](https://supabase.com) project.

## Put it online

### 1. Database (Supabase)

1. Create a free project at [supabase.com](https://supabase.com/dashboard). Pick a region near you.
2. Open **SQL Editor**, paste all of [`supabase/schema.sql`](supabase/schema.sql), and press **Run**.
3. Under **Authentication → Sign In / Providers → Email**, turn **Confirm email** off, and set the minimum password length to 8.
   Supabase's built-in mailer only delivers to your own team, so with confirmation on, friends could not finish signing up.
   (To keep it on, connect your own mail server under **Authentication → SMTP**.)
4. Copy the **Project URL** and the **publishable** key (API settings). Never use the secret key here.

### 2. Website (GitHub Pages)

1. Push this folder to a GitHub repository with a `main` branch. On GitHub's free plan the repository has to be public. It contains no secrets.
2. In the repository, **Settings → Pages → Source**: choose **GitHub Actions**.
3. **Settings → Secrets and variables → Actions → Variables**: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`.
4. **Actions → Deploy to GitHub Pages → Run workflow**. The address appears when it finishes, usually `https://YOUR-NAME.github.io/REPOSITORY/`.
5. Back in Supabase, set **Authentication → URL Configuration → Site URL** to that address, and add it under **Redirect URLs** too. Password reset links need this.

Every later push to `main` runs the tests and updates the site.

### Good to know

- **Install it:** open the site on your phone, then *Share → Add to Home Screen* (iPhone) or *Install app* (Android).
- **Free projects pause after about a week without use.** Nothing is lost: press **Restore** in the Supabase dashboard.
- **Backups:** the free plan has no automatic ones. Use *Account → Download a full backup* now and then.
- **Forgotten passwords:** reset emails only reach friends if you connect an SMTP server.
- **Strangers:** anyone who finds the site can create an account, but sees only their own data. When all your friends are in, turn off **Allow new users to sign up** in Supabase.
- **Email is not proof of identity** while confirmation is off. Prefer invite links to adding people by email.

## Run it locally

Needs Node 22+ and Docker.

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

React and TypeScript, built with Vite. Amounts are whole cents everywhere. The browser cannot touch database tables: it calls functions in `supabase/schema.sql`, and each one checks who is asking. Balances are worked out in `src/lib/balances.ts`.
