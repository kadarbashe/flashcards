# Host your own Flashcards app

This guide puts your own copy of the Flashcards app on the internet, for free. You don't need to know how to code. You'll click through a few websites and paste some commands that are already written for you.

Plan on about 30 minutes the first time.

## What you'll end up with

- Your own copy of the app's code on GitHub.
- A free MongoDB Atlas database that holds your decks and cards.
- The app running on Vercel at an address like `flashcards-abc123.vercel.app`, on your phone and your computer.
- One account, kept by Clerk, a sign-in service. It's yours, and nobody else can sign up.

## Before you start

Make a free account on each of these sites:

1. GitHub: https://github.com/signup
2. MongoDB Atlas: https://www.mongodb.com/cloud/atlas/register
3. Vercel: https://vercel.com/signup. Choose the free Hobby plan, then sign up with **Continue with GitHub**. Using your GitHub account here saves a step later.
4. Clerk: https://dashboard.clerk.com/sign-up

Open a blank notes file too. Notepad is fine. You'll collect a few values in it along the way and paste them into Vercel at the end. Some of them are secrets, so delete the notes file when you're done.

## Step 1. Copy the code to your GitHub

GitHub calls this copy a fork.

1. Open https://github.com/kadarbache/flashcards
2. Click **Fork** near the top right.
3. Leave everything on the next page as it is and click **Create fork**.

Your copy now lives at `github.com/YOUR-NAME/flashcards`. The rest of this guide uses your copy, not the original.

## Step 2. Create the database

1. Log in to MongoDB Atlas. When it asks you to create a cluster, choose the free one, called M0.
2. For the provider pick **AWS**, and for the region pick **N. Virginia (us-east-1)**. Do this even if you live far away. Vercel runs the app in Washington, D.C. by default, and the app talks to the database several times for every page, so the two should sit close together. Click **Create**.
3. Atlas asks you to create a database user. Type any username. For the password, click **Autogenerate Secure Password**, then **Copy**. Paste the username and password into your notes, then click **Create Database User**.

   Use the generated password rather than your own. It only has letters and numbers, and symbols like `@` or `/` would break the connection string in a later step.

   If Atlas never asked about a user, open **Database Access** in the left menu and click **Add New Database User**.
4. Let Vercel reach the database. In the left menu, open **Network Access**. Click **Add IP Address**, then **Allow Access from Anywhere**. The box fills in `0.0.0.0/0`. Click **Confirm**.

   Vercel's servers don't have fixed addresses, so there's no shorter list to type in. The database user's password still guards your data.
5. Get the connection string. In the left menu, open **Clusters**. Click **Connect** next to your cluster, then **Drivers**. Copy the line that starts with `mongodb+srv://`.
6. Paste it into your notes. Find `<db_password>` in it and replace the whole thing, `<` and `>` included, with the password from step 3. Some Atlas screens write `<password>` instead.

It should look like this, with your own details:

```
mongodb+srv://myuser:Xk29fLq81mZt@cluster0.ab1cd.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0
```

Label it `MONGODB_URI` in your notes.

## Step 3. Set up sign-in

Clerk keeps your account and runs the sign-in screen, so the app never sees your password.

1. Log in to the Clerk dashboard and create an application. Call it `flashcards`. Leave **Email** ticked. Tick **Google** too if you'd like to sign in with your Google account. Click **Create application**.
2. Open the **API keys** page. Copy the two keys into your notes:
   - The **Publishable key** starts with `pk_test_`. Label it `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`.
   - The **Secret key** starts with `sk_test_`. Label it `CLERK_SECRET_KEY`.
3. Stop strangers from signing up. Open the **Access mode** page, choose **Invite-only**, and save. Anyone who can sign in sees all your cards, so don't skip this.
4. Create your account. Open **Users** and click **Create user**. Type your email and a password, then create it.

## Step 4. Make the reminder keys (optional)

The evening reminder needs three random keys. Skip this step and everything else still works; the reminder just stays off.

A Codespace makes them. It's a temporary computer that GitHub runs for you inside your browser. Nothing gets installed on your own computer. Personal GitHub accounts get free hours every month, and this uses a few minutes of them.

1. Go to your fork, `github.com/YOUR-NAME/flashcards`.
2. Click the green **Code** button, open the **Codespaces** tab, and click **Create codespace on main**.
3. Wait a minute or two. A code editor opens in your browser. At the bottom is the terminal, a panel where you type commands. Its last line ends in `$`.

   No terminal? Press `Ctrl` and the `` ` `` key together. That key sits above `Tab`.
4. Click inside the terminal, paste this, and press `Enter`. It downloads what the setup command needs. Wait until a fresh line ending in `$` appears.

   ```bash
   npm install --omit=dev
   ```

   If `Ctrl + V` doesn't paste, right-click in the terminal and choose **Paste**. Your browser may ask for permission to use the clipboard. Allow it.
5. Make the keys. Paste this and press `Enter`:

   ```bash
   npm run setup-reminders
   ```
6. Open the file it wrote:

   ```bash
   code .env.local
   ```

   It has three lines like these, with long random values:

   ```
   VAPID_PUBLIC_KEY="..."
   VAPID_PRIVATE_KEY="..."
   CRON_SECRET="..."
   ```

   Click inside the file, select everything, copy it, and paste it into your notes.
7. Delete the Codespace, because it holds your secrets. Go to https://github.com/codespaces, click the **···** button next to your codespace, and choose **Delete**.

You don't need to save or commit anything in the Codespace.

## Step 5. Put the app on Vercel

1. Log in to Vercel. Click **Add New...**, then **Project**.
2. Under **Import Git Repository**, find `flashcards` and click **Import**.

   If it isn't listed, Vercel shows a link to give it access to your GitHub repositories. Follow it, allow access to `flashcards`, and come back.
3. Leave the project name and the other settings as they are. Open the **Environment Variables** section.
4. Add each value from your notes, one at a time. Put the name in **Key** and the value in **Value**. Leave out the quote marks around the value.

   | Key | Value |
   |---|---|
   | `MONGODB_URI` | The connection string from step 2 |
   | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | The key starting `pk_test_` |
   | `CLERK_SECRET_KEY` | The key starting `sk_test_` |
   | `VAPID_PUBLIC_KEY` | From step 4, if you did it |
   | `VAPID_PRIVATE_KEY` | From step 4, if you did it |
   | `CRON_SECRET` | From step 4, if you did it |
5. Click **Deploy**. The build takes one to three minutes.
6. When the congratulations screen appears, click **Continue to Dashboard**. Your app's address is listed under **Domains**, something like `flashcards-abc123.vercel.app`. Open it.
7. Sign in with the email and password from step 3. The sign-in box is right there on the first page.

The sign-in box shows a small "Development mode" label. That's expected: Clerk's other mode needs a web address you own, and this one works fine for your own flashcards.

## Step 6. Put it on your phone

Open your app's address on your phone and sign in. Then:

- Android, in Chrome: open the **⋮** menu and tap **Install app** or **Add to Home screen**.
- iPhone, in Safari: tap the **Share** button, then **Add to Home Screen**.

From then on it opens like any other app. To get the evening reminder, turn it on from the app's home screen. On iPhone this only works once the app is on your Home Screen, with iOS 16.4 or later.

## Optional: the AI voice and Find a word

Get a free key at https://aistudio.google.com/apikey and add it to Vercel as `GEMINI_API_KEY`, following "Changing a setting later" below. It turns on two things:

- A natural-sounding voice on the speaker buttons. Without it, your device's built-in voice reads the words.
- The Find a word page. Describe a word you've forgotten and the app looks for it in your cards.

The file `.env.example` in your fork lists the other optional keys and what each one does.

## Changing a setting later

Vercel reads your settings only when it builds the app. After you add or change one, you have to rebuild.

1. In Vercel, open your project, then **Settings**, then **Environment Variables**. Add or edit the value and save.
2. Open **Deployments**. On the top one, click **···**, then **Redeploy**, and confirm.

To change your password or email, tap your picture in the top right corner of the app, then **Manage account**. No redeploy needed.

## Getting updates

Your copy doesn't change when the original app gets new features. To pull them in:

1. Open your fork on GitHub. When it's out of date, a line near the top says your branch is some number of commits behind.
2. Click **Sync fork**, then **Update branch**.

Vercel spots the change and rebuilds your app within a few minutes. Your decks and cards live in your database, so updates don't touch them.

## If something goes wrong

**The build fails with "Missing publishableKey", or no sign-in box appears under "Welcome back".**
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is missing or has a typo in its name. Fix it in Vercel and redeploy.

**The sign-in box says sign-ups are restricted, or doesn't know your email.**
Your account doesn't exist yet. Create it in Clerk under **Users** (step 3, part 4).

**Signed in, but the page still shows "Welcome back", or the app shows a server error.**
`CLERK_SECRET_KEY` is probably missing, or it comes from a different Clerk application than the publishable key. Copy both again from the same application's **API keys** page and redeploy.

**A page titled "Connect a database".**
The app can't reach MongoDB. Check that `MONGODB_URI` has your real database password where `<db_password>` was, and that Network Access in Atlas lists `0.0.0.0/0`. That page also talks about `.env.local` and restarting a server. Those steps are for developers running the app on their own computer, so skip them. Fix the value in Vercel and redeploy.

## Good to know

- Everything here is free for one person's flashcards. Atlas's free database holds 512 MB, which is a lot of cards. Vercel's free Hobby plan is for personal, non-commercial use. Clerk's free plan covers far more people than one.
- The app has exactly one account. For someone else to have their own flashcards, they follow this guide and get their own copy.
- The evening reminder goes out once a day, at some point between 17:00 and 18:00 UTC. To move it, edit two files in your fork on GitHub and put the same new hour, in UTC, in both:
  - In `vercel.json`, change the `17` in `"0 17 * * *"`.
  - In `src/lib/reminders.ts`, change the `17` in `export const REMINDER_UTC_HOUR = 17;`.

  Open each file on GitHub, click the pencil icon to edit it, then click **Commit changes**. Vercel rebuilds on its own.
