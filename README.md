# Card Stack

A to-do list that works like a stack of index cards. Write a task on a card, add notes, sort cards into piles, then flip through the stack one card at a time. Tap ✓ Done to toss a card onto the Done pile, or "Later" to send it to the back.

It's a plain HTML/JS site (no build step), hosted free on GitHub Pages, with Firebase for sign-in and syncing between your phone and computer.

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `styles.css` | The index-card look |
| `app.js` | All the app logic |
| `firebase-config.js` | **Where you paste your Firebase settings** |
| `firestore.rules` | Security rules so only you can see your cards |

Until you fill in `firebase-config.js`, the site runs in **demo mode** and saves cards only in your current browser.

## Setup (about 15 minutes)

### 1. Create the Firebase project
1. Go to <https://console.firebase.google.com> and click **Create a project**. Any name works (e.g. `card-stack`). Google Analytics is optional; you can turn it off.
2. On the project home page, click the **Web** icon (`</>`) to add a web app. Give it a nickname. Skip "Firebase Hosting".
3. Firebase shows a `firebaseConfig = { ... }` block. Copy those values into `firebase-config.js`.

### 2. Turn on Google sign-in
1. In the left menu: **Build → Authentication → Get started**.
2. Under **Sign-in method**, choose **Google**, flip it to **Enable**, pick your support email, and **Save**.

### 3. Create the database
1. **Build → Firestore Database → Create database**.
2. Pick a location near you and start in **production mode**.
3. Open the **Rules** tab, replace everything with the contents of `firestore.rules`, and click **Publish**.

### 4. Put it on GitHub Pages
1. On GitHub, create a new repository (e.g. `card-stack`). It can be public; your config isn't secret and the rules protect your data.
2. Upload all the files to the repository root (**Add file → Upload files**), then commit.
3. Go to **Settings → Pages**. Under "Build and deployment", set **Source: Deploy from a branch**, **Branch: main / (root)**, and save.
4. After a minute your site is live at `https://YOUR-USERNAME.github.io/card-stack/`.

### 5. Allow sign-in from your site
In Firebase: **Authentication → Settings → Authorized domains → Add domain**, and add `YOUR-USERNAME.github.io`.

Open the site, sign in with Google, and start writing cards. Tip: on your phone, use **Share → Add to Home Screen** so it opens like an app.

## How your data is stored

```
users/{your uid}/decks/{pileId}  → { name, order, createdAt }
users/{your uid}/cards/{cardId}  → { title, notes, deckId, order, done, doneAt, createdAt }
```

The app caches your cards on the device, so it still works with no signal and syncs when you're back online. Firebase's free Spark plan is far more than enough for this.

## Running it on your computer (optional)

Browsers won't load the JavaScript modules from a double-clicked file, so serve the folder:

```
python3 -m http.server 8000
```

Then open <http://localhost:8000>. `localhost` is already an authorized domain in Firebase.
