# Student planner

A planner that pulls assignments from Canvas and events from Google Calendar on its own. It runs entirely on GitHub: a scheduled Action fetches the calendar feeds, encrypts them, and publishes the site to GitHub Pages. No server and no API tokens.

**[Try the demo](https://egyfaha.github.io/canvasplanner/?demo)** with made-up classes.

## Features

- New assignments and changed due dates arrive about every 4 hours
- Day, week, month, course, and priority views, sorted by the priority you set
- Mark each item not started, started, or done
- Optional time estimates, with the total work left for the day, week, and month
- Daily, weekly, and monthly progress bars
- Syllabus tab: reads lecture topics and exam dates from a PDF or Word syllabus
- Google Calendar events alongside your assignments, and links to add an item to Google Calendar
- Dark and light pages
- Canvas and Google data is encrypted before it is published

## Set it up

1. **Create a public repository** on GitHub and add these files to its `main` branch. The hidden `.github` folder must be included. (Pages needs a public repository on GitHub's free plan.)
2. **Turn on Pages.** Go to **Settings > Pages** and set **Source** to **GitHub Actions**.
3. **Copy your feed link.** In Canvas, open **Calendar** and select **Calendar Feed**. Treat this link like a password.
4. **Add your secrets.** Go to **Settings > Secrets and variables > Actions** and choose **New repository secret** for each:

   | Name | Value |
   | --- | --- |
   | `CANVAS_ICS_URL` | The Canvas feed link |
   | `PLANNER_PASSPHRASE` | A long passphrase, at least 14 characters. Use 5 or more random words, and don't reuse a password. |
   | `GOOGLE_ICS_URL` | Optional. Your Google Calendar link, from the section below |

5. **Run it.** Go to **Actions > Sync and deploy > Run workflow**. When it finishes, the site is at `https://YOUR-USERNAME.github.io/YOUR-REPO/`.

Until the secrets are added, the site works in demo mode only.

## Connect Google Calendar (optional)

**Show Google events in the planner.** On a computer, open Google Calendar's **Settings**, pick your calendar under **Settings for my calendars**, choose **Integrate calendar**, and copy the **Secret address in iCal format**. Save it as the `GOOGLE_ICS_URL` secret and run the workflow again. Treat this link like a password. School accounts may hide it.

**Show Canvas assignments in Google Calendar.** Next to **Other calendars** in Google Calendar, choose **+ > From URL** and paste your Canvas feed link. Google can take up to a day to refresh it.

**Add one item.** Select **Edit** on a saved task or exam, then **Add to Google Calendar**. A time estimate sets how long the block is.

## How it works

```
Canvas + Google feeds -> GitHub Action (parse, encrypt) -> GitHub Pages -> your browser (decrypt)
```

`scripts/sync.mjs` keeps the assignments from Canvas and expands repeating Google events with [ical.js](https://github.com/kewisch/ical.js). It derives a key from the passphrase with PBKDF2 (SHA-256, 600,000 rounds) and encrypts with AES-256-GCM. The browser does the reverse with the Web Crypto API.

`site/syllabus.js` reads a syllabus in the browser, using [PDF.js](https://mozilla.github.io/pdf.js/) for PDFs. It looks for dates, a topic column, and exam wording, then shows what it found for checking. No AI service is involved.

## Privacy

- The feed links and passphrase live only in GitHub secrets. The script never prints them, and it hides raw error details.
- Nothing from Canvas or Google is committed. The encrypted file goes straight to Pages during deployment.
- Anyone can download the encrypted file and try to guess the passphrase, so a long random one matters.
- "Keep me unlocked" stores the passphrase in that browser. Leave it off on shared computers.
- Syllabus files are read on your device and never uploaded.
- Checkmarks, started marks, priorities, estimates, your own tasks, lecture topics, and exams are stored unencrypted in your browser and aren't sent anywhere, unless you select **Add to Google Calendar**. Locking the planner doesn't erase them.

## Good to know

- Everything you add yourself stays in one browser. It doesn't sync between devices, and clearing site data erases it.
- Syllabus layouts vary, so check the topics and dates before saving. Scanned syllabi have no text to read, so paste the schedule instead.
- The Canvas feed doesn't say what you have submitted, so older work shows under **Earlier** until you check it off.
- Assignments without a due date aren't in the feed. Calendar events, such as lectures, are left out.
- GitHub can start scheduled runs late. It also pauses them in public repositories after 60 days without repository activity. If that happens, open the **Actions** tab and turn the workflow back on.
- If a sync fails, the last working version of the site stays up.

## Run it on your computer

Needs Node 22 or later and Python 3.

```
npm ci
npm test
python3 -m http.server 8000 --directory site
```

Then open `http://localhost:8000/?demo`.

To change how often it syncs, edit the `cron` line in `.github/workflows/deploy.yml`.

Fonts (Bodoni Moda, Pinyon Script, Mulish) are under the SIL Open Font License, and PDF.js is under the Apache License 2.0. License files are in `site/fonts` and `site/vendor`.
