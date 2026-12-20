# Flashcards

An Anki-style spaced-repetition app: decks of cards, a review session graded
with **Again / Hard / Good / Easy**, and a scheduler that decides when each card
comes back.

Next.js 16 (App Router) · MongoDB via Mongoose · Clerk · Tailwind v4 · Google Sans · TypeScript.

## Getting started

```bash
npm install
cp .env.example .env.local   # then paste your MongoDB Atlas URI and Clerk keys
npm run dev
```

In Atlas: **Connect → Drivers**, copy the connection string, replace
`<password>`, and add your IP under **Network Access**. The database and its
collections are created on first write. If the app cannot reach MongoDB it says
so on screen instead of throwing a stack trace.

```bash
npm test          # unit + integration tests
npm run lint
```

## How the scheduling works

Every card carries four numbers and a state: an **interval** in days, an **ease**
multiplier, a **due** date, and where it is in its lifecycle (`new`, `learning`,
`review`, `relearning`).

**New cards** start in [Learn](#learn). A word finished there skips the ladder
below: it graduates with a 1-day interval at the starting ease of 2.5. A new
card that skips Learn (you already know the word) walks a short learning
ladder — 1 minute, then 10 minutes — before it gets a real interval. `Good` moves up a rung, `Again` drops back to the
first, `Hard` repeats the current one, and `Easy` skips the ladder entirely and
graduates the card with a 4-day interval. Ease is deliberately left alone during
learning: a card being learned has not earned a meaningful ease yet.

**Graduated cards** follow SM-2:

| Button | Next interval | Ease |
| ------ | ------------- | ---- |
| Again  | back to relearning, interval reset | −0.20 |
| Hard   | interval × 1.2 | −0.15 |
| Good   | interval × ease | unchanged |
| Easy   | interval × ease × 1.3 | +0.15 |

Two details that matter:

- **Ease has a floor of 1.3.** Below roughly that, intervals stop growing
  usefully and a card you keep failing would otherwise spiral into being shown
  forever.
- **Intervals are computed with the ease the card came in with**, and the ease
  adjustment applies to the *next* review. Doing it the other way round makes an
  `Easy` answer compound twice in one press.

A **±5% fuzz** is applied to intervals of 2.5 days and up, so a batch of cards
learned in one sitting does not come back as one indivisible clump months later.
Shorter intervals are left alone — spreading a one-day interval by 5% moves it
by an hour, which is noise.

Successful answers can never shorten an interval, and everything is capped at
100 years.

### FSRS beside SM-2

Every answer also goes through FSRS, version 6, by way of the `ts-fsrs`
library and its default weights. FSRS keeps two numbers per card instead of an
ease: **stability**, the days until the chance of recalling the card falls to
90%, and **difficulty**, from 1 to 10. It brings a card back on the day its
predicted recall falls to the rate you aim for, and it counts the time that
really passed, so a late pass raises stability more than an on-time one.

SM-2 sets the dates unless you switch, on the [progress page](#progress).
Until then FSRS only watches. Its state lives on the card (`fsrs`), and each
history row notes what both schedulers made of the answer (`compare`): the
interval each gave, and how likely FSRS thought it was, just before the
answer, that you still knew the card. Cards answered before FSRS ran get their
state by replaying their history, a word from Learn starting on the day it was
learned, and their old rows get the same notes, so the comparison starts from
your past answers. The progress page does this catching up, for at most four
seconds a visit.

**Switching** moves no due dates. Each card changes hands at its next answer,
and the scheduler taking over carries on from the interval it finds. While
FSRS is in charge it sets a card's state, step, interval and due date. SM-2
still runs beside it and keeps the ease, lapses and reps, so switching back
loses nothing. FSRS walks the deck's own learning and relearning steps, and
**FSRS aims for you to remember** sets its rate: 85%, 90% or 95%. Higher keeps
more and costs more reviews. If FSRS ever fails on an answer, SM-2 schedules
that one.

## Layout

```
src/lib/srs/          the schedulers — pure, no database, no React
  types.ts            ReviewState, SchedulerConfig, DEFAULT_CONFIG, the choice of scheduler
  scheduler.ts        SM-2: review(card, grade) -> card
  fsrs.ts             FSRS-6 through ts-fsrs, with the same grades and ladders
  scheduler.test.ts   43 unit tests
src/lib/
  decks.ts            queries: deck lists, the review queue, card lists
  review.ts           answer a stored card through both schedulers and write history
  fsrs-db.ts          which scheduler is in charge, FSRS rebuilt from history, the comparison
  progress.ts         the progress page's sums (pure); -db.ts reads them
  show-first.ts       a deck's Show first setting (pure)
  deck-limit.ts       a deck's optional card limit (pure); cards.ts enforces it
  question.ts         what a review card asks: the word, a gap or the meaning (pure)
  review-lessons.ts   writes the gap sentences for review words on Mix decks
  game.ts             XP, combo, levels, streak and daily goal (pure)
  stats.ts            the player's XP, level and streak from the history
  streak-freeze.ts    when freezes are spent, and buying one (pure); -db.ts saves
  blitz.ts            Blitz questions built from a deck's own cards (pure)
  word-of-the-day.ts  Word of the Day record and streak (pure); -db.ts picks and saves
  boss.ts             boss words: hearts, fights and picking (pure); -db.ts saves
  recap.ts            the weekly recap's sums (pure); -db.ts reads a week, -image.tsx draws it
  collection.ts       Bronze/Silver/Gold ranks from a card's interval (pure)
  reminders.ts        evening reminder wording and timing (pure); -db.ts sends
  learn.ts            Learn's rules: the day's words, turn order, questions, typed answers (pure)
  learn-ai.ts         a word's example sentences and the check of yours, from Gemini
  learn-db.ts         picks the day's words, saves each answer, finishes words into review
  import.ts           pasted text -> cards (pure)
  transcript.ts       links, caption files, sentences, clickable words (pure)
  transcript-sources.ts  YouTube and Supadata; transcripts-db.ts saves and serves
  dictionary.ts       word lookups: Free Dictionary, then Wiktionary
  ai-meaning.ts       a word's meaning in its sentence, from an AI model on OpenRouter
  pronunciation.ts    a word read aloud by a Gemini voice; the phone keeps the clips
  speakable.ts        which text the voice will read (pure)
  voices.ts           the device's most natural English voice, for when there is none (pure)
  db/                 Mongoose connection and models
src/app/
  actions.ts          Server Actions (thin wrappers over lib/)
  page.tsx            home: streak, daily goal, level, decks
  help/               how to play
  learn/              Learn: today's new words, five tasks each, before review
  decks/[id]/         deck detail: import, settings, cards
  decks/[id]/review/  the review session (swipe to answer)
  decks/[id]/practice/  ungraded practice, outside the scheduler
  decks/[id]/blitz/   timed multiple choice, outside the scheduler
  word/               Word of the Day, one learned word a day
  boss/               the boss fight: a word you keep forgetting, back for a week
  recap/              your week, Monday to Sunday; recap/image is the picture to share
  collection/         the album: every word with its medal
  progress/           reviews coming up, how much sticks, SM-2 or FSRS, days studied
  watch/              a YouTube video with its transcript; tap words to keep them
  api/cron/reminders/ the evening reminder job, called by Vercel Cron
  api/speech/         a word's spoken clip, for the speaker on cards and the word sheet
  manifest.ts, icons/ what makes the app installable, and the reminder's status bar badge
```

SM-2 is a pure `(card, button) -> card` function with `now` and the random
source injected, and the FSRS wrapper takes `now` too, which is what makes the
behaviour above testable without a database or a browser. Nothing outside
`src/lib/srs` knows how intervals are chosen: `review.ts` runs both and saves
what the one in charge decided.

## Learn

A word saved a minute ago passes its first one-minute check from short-term
memory and is gone the next day, and a flip-and-swipe card never asks you to
spell it or use it. So new cards don't go straight into review. They wait in
**Learn** (`/learn`), which takes a few a day through five tasks:

1. **Meet it.** The word is read aloud (unless sound is off), with its meaning,
   the sentence you saved it from, four more example sentences, up to five
   words it often goes with, and one word it is easy to mix up with.
2. **Fill the gap.** One of the sentences with the word taken out, and four
   words to choose from: the right one and three of your own cards, the same
   part of speech first.
3. **Spot it.** Two sentences, one of them using the word wrongly. Pick the
   right one.
4. **Type it.** Spell the word from its meaning, and after a miss from a
   sentence with a gap. Case, punctuation and spaces don't count. The form in
   the sentence ("annexed") is as good as the card's ("annex"), a phrase needs
   every word, and one wrong letter in a word of five letters or more passes,
   with the spelling shown.
5. **Use it.** Write a sentence of your own. Gemini judges only whether the
   word is used right, not the rest of the grammar, and shows a fixed version.
   When Gemini can't be reached, you judge it yourself against two examples.

The tasks go in turns: every word does a task before any word does another, so
the others come in between and each word has to be pulled back from memory. A
missed task waits behind every other word. From the second miss on the same
task the answer is shown, and the task comes back once more. Each answer is
saved as it is given, so leaving the page and coming back carries on where you
were.

A word that passes all five goes into review due tomorrow and earns 30 XP. The
XP counts towards the level and the XP to spend, but not the daily goal, the
streak or the evening reminder: those stay about reviews. Learn writes no
history row. Its progress and XP live on one row per word in `learnings`.

**The day's words.** 5 a day to start, set from 3 to 15 with − and + on the
Learn page. Days follow your time zone, like the streak, and the day's pick is
saved. Words left unfinished carry over: they go first the next day and count
towards its limit, then come the oldest words waiting. When the day's words
are done, **Learn 5 more** picks more.

**Skipping.** "I already know this" sends a word to review as an ordinary new
card, on the 1m/10m ladder, and the next waiting word takes its place. Import
has an "I already know these" box that does the same for a whole paste, and
the API takes `"known": true`.

**The sentences** are written by Gemini when a session starts, for every word
that has none yet, all at once, and saved on the card (`lesson`), so Gemini
writes them once per word. They use `GEMINI_API_KEY` and the same models as
[Find a word](#find-a-word), switching to the spare model when one is busy.
Without a key, the page says how to add one. If a word's sentences can't be
written, the session waits on **Try again**, or that word can be skipped. A
sentence that looks wrong has a **Wrong?** button that writes a new one.

Spot it's wrong sentences get a second request. Asked for mistakes with one
meaning in mind, the model would sometimes write a correct use of another
("parked by the curb" for curb, *to limit*), which would teach that good
English is wrong. So it writes four, and a second request, shown only the
word and not the card's meaning, judges whether each is a correct use in any
sense. Only the real mistakes are kept, two at most. When none survive, the
lesson is written once more; when that one has none either, the word skips
Spot it. Each Gemini request gets 10 seconds before the other model is tried,
within 25 seconds in all.

## The review queue

`getNextCard` serves, in order: **learning cards that are due**, then **due
reviews**, then **new cards** that skipped Learn. Learning cards jump the queue
because their steps are minutes wide — making you wait out a pile of reviews
would blow straight past a one-minute step.

**Learn has a daily limit; review has none.** New words reach review through
Learn, a few a day, so the limit sits there. A new card that skipped Learn is a
word you already know, so it goes into rotation straight away with no cap. The
deck page counts the cards still waiting in Learn under **To learn**, apart from
review's own **New**.

Grading returns the next card from the server, so the client never has to work
out whether a one-minute step has come back around. When nothing is due but a
card is a minute away, the screen counts down and pulls it in when it lands.

### The review screen

Tap the card to flip it, then swipe to answer: **left** Again, **down** Hard,
**right** Good, **up** Easy. There are no grade buttons. Once the card is face
up, four tiles under it show the interval each swipe would give, and while you
drag, a stamp on the card shows it too ("Good, back in 10m"). Let go short of
the edge and the card springs back.

A swipe calls the same `gradeCard` as the old buttons did, so the schedule
cannot tell the difference.

Keyboard: **space** flips, the **arrow keys** answer the same way the swipes do,
**1-4** grade too, **U** undoes, **S** skips. On a wide screen a side panel
shows today's goal, the round so far and the keys.

**What the card asks.** **Show first** in a deck's settings picks what faces
up before the flip. **Mix**, the default for new decks, takes turns on each
card by how many times it has been answered: the word, then one of its
sentences with the word taken out ("Which word fills the gap?"), then the
meaning, then round again. The gap's answer shows the sentence filled in, then
the word and its meaning. A card with no sentence to gap takes turns between
the word and the meaning. **Word first** always shows the word: say the
meaning. **Meaning first** always shows the meaning, with its label (like
"noun") and the word blanked out if the meaning uses it: name the word, the
harder direction. Practice shows the word first on Mix and follows the other
two. None of it touches the schedule: a card keeps one schedule whatever it
asks. Undo brings the same question back.

The gaps come from the sentences Learn wrote and from the card's own example.
A word that never went through Learn has none, so on a Mix deck the review page has
Gemini write them in the background: three words when a session opens and one
more after each answer, soonest due first. A word whose sentences can't be
written waits a day before the next try. Without `GEMINI_API_KEY` those words
take turns between the word and the meaning. A deck already set to Word first
or Meaning first stays that way; switch it to Mix in its settings.

- **Undo** restores the card from a complete snapshot taken before the answer --
  state, step, interval, ease, due date, lapses, reps and FSRS's state -- then deletes the
  history row, which also refunds the new-card allowance it consumed. A partial
  record would quietly lose the ease drop, so the whole of it is stored.
- **Skip** sets a card aside for this session only. Skipped cards are filtered
  out of the draw but stay in the counts, because they really are still due.

The two writes behind an answer -- the history row and the card -- are not
atomic, since transactions would need a replica set and that rules out a
standalone test server. The history row is written **first** on purpose: if it
fails the card is untouched and the answer simply does not count, whereas the
other order would move the card with no way to undo it.

## Practice

**Practice** on a deck runs through every card in it, shuffled, whether or not
anything is due. There are no grade buttons: flip, look, move on. Use it when
nothing is scheduled and you want to go through the words anyway.

It sits outside the scheduler on purpose. The page reads each card's two sides
and nothing else, and the screen imports no Server Action, so there is nothing
it could call to move a due date, change an ease or add a history row. A
practice run does not count towards "answered today" either. Review decides when
you see a card next; practice has no say in it.

Swipe left for the next card and right to go back. Every card has its own
colour, and the background blends from one to the next as you drag.

Keyboard: **space** reveals the answer and then moves on, **left / right
arrow** step back and forward. At the end, **Shuffle and go again** deals the
deck in a new order.

## The game layer

XP, levels, streaks and combos sit on top of the scheduler and never change
when a card comes back.

- **XP.** Every answer is worth 10 XP whatever the grade, so "Again" costs
  nothing and there is no reason to lie to the scheduler. The XP is stored on
  the history row, so undoing an answer takes it back.
- **Combo.** Answers with no pause longer than 20 seconds between them build a
  run: x1.5 XP from 3 in a row, x2 from 6.
- **Levels.** Level n needs 200 + 50(n-1) XP. Ranks go from Rookie to Sage.
  Beating a boss adds 150 XP on top of the answers, and each word finished in
  Learn adds 30. Knowing the Word of the Day adds 100, and saying you did not
  know it takes 500 off.
- **Daily goal and streak.** A day counts when its answers reach the goal (20
  to start, set with - and + on the home screen). Only review answers count;
  Learn does not. Days in a row make the
  streak. Days follow the browser's time zone, which the app keeps in a `tz`
  cookie, so midnight is your midnight and not the server's.
- **Streak freezes.** Offered on the home screen only after a streak breaks,
  for 2,000 XP, up to 2 held at once. When a day ends without the goal, a
  held freeze covers it: the streak goes on, and the frozen day does not add
  to it. Freezes are spent only when they can cover every missed day since
  the streak was last kept. A freeze also covers days missed before it was
  bought, so buying one the day after a miss repairs the streak. A gap
  longer than the freezes you can hold, or one with a finished day of goal
  met after it, stays broken. Held freezes are spent the first time the app
  reads the streak after the day ends (opening the app, or the evening
  reminder), and a freeze bought into an open gap is spent as soon as the
  home screen reloads. XP spent on freezes comes off the XP shown at the top
  of the home screen, not off the level, which counts all the XP ever earned.

## Blitz

A minute of multiple choice: the word, and four meanings taken from the same
deck. Three hearts, and right answers in a row score more (100, then 200 from 3
in a row, 300 from 6). Only the best score per deck is saved. Like practice it
never touches a card, so it can be played as often as you like. It needs at
least 4 cards in the deck.

## Word of the Day

Once a day, one word you have already learned (a card that has graduated to
review, in any deck) comes back as a single flashcard. Flip it, then say whether
you knew it: Knew it or Missed it, or swipe right or left. One answer a day. The
screen counts the days you knew it and the days you missed it, keeps a streak of
days in a row you answered, and shows the last four weeks on a calendar.

**A miss costs XP, not the streak.** Showing up is what the streak counts, so
Missed it keeps it going. It takes 500 XP off instead, or all the XP left when
there is less. The XP comes off the XP itself, so a miss can lower the level,
unlike spending on freezes or restores. The cost is kept on the day's row
(`missCost`), so a later price change leaves past misses alone, and misses from
before misses cost anything cost nothing. Only a day with no answer breaks the
streak.

**Knowing it earns XP.** Knew it adds 100 XP, a restored day's late answer
included. Like the miss's cost it is kept on the day's row (`xp`), so words
known before knowing paid anything earn nothing. It counts towards the level and
the XP to spend, but not the daily goal, the same as Learn's XP.

The pick for a day is saved, so it stays the same all day, and the word is
copied onto that day's row so the history still reads right after a card is
edited or deleted. Words from the last 30 days are not picked again while others
are left. Days follow your time zone, like the streak. It never touches a card's
schedule.

**Restore cards.** A missed day on the calendar can be restored: tap it, pay
1,000 XP, and the day's word comes back to answer late. There are 3 restore
cards a calendar month, unused ones do not carry over, and they reach back as
far as the calendar does (28 days), never before the first word was picked. A
day the app was never opened gets a word picked when it is restored. Paying
comes first, so a restore is never a free look at the meaning, and the list of
earlier words hides the meaning of a day until it is answered. Answering it puts
the day back in the streak; Knew it earns its 100 XP and Missed it costs its 500 XP as well. Restored days wear a small
clock badge, so they never pass for on-time answers: outlined on the calendar,
and in the list with the day they were restored on. The restore is stored on the day's row (`restoredOn`, the
day it was used, and `restoreCost`), and the XP comes off the XP to spend the
same way freezes do, never off the level.

## Boss words

A word you keep forgetting comes back as a boss. A card that has lapsed three
times or more (learned, then forgotten in review) becomes the boss for seven
days, the one that has slipped most often first. Once a day you fight it on
`/boss`: read the word, flip, and say whether you knew it. Three days in a row
beats it: it goes into the trophy case and is worth 150 XP. A miss, or a day
without a fight, heals it back to three hearts. A boss not beaten in its seven
days gets away; the next boss comes the day after its week ends, and one that
got away sits out a week while another word qualifies.

Like Word of the Day, a fight never touches the card's schedule: it is a
self-graded check on top. Each boss is a row in `bosses`, with the word copied
onto it so the trophy case survives the card being edited or deleted. A beaten
boss only comes back if it lapses again after being chosen. Its 150 XP is
stored on the row and added to the answers' XP, the same way an answer's XP
lives on its history row.

## Weekly recap

`/recap` adds up a week, Monday to Sunday: cards answered against the week
before (for the week still going, against the week before up to the same
moment), XP (bosses and Learn included), days on goal and the streak, words
learned (cards that graduated, and words finished in Learn), new silver and gold medals, the best combo, minutes on
cards (each card counts a minute at most), words added, videos watched, Word of
the Day, bosses beaten, and the hardest word answered right that week.

Nothing is stored for it: it is all read back from the history, so any past
week can be shown and the arrows step between them. On a Sunday it shows the
week ending that day; the rest of the week, the last full one. The best combo
is worked out again from the answer times, with the same 20-second rule, and
days are cut on your time zone like the streak.

**Make a picture to share** draws the week as a 1080 × 1350 PNG
(`/recap/image?week=YYYY-MM-DD`, behind the sign-in) with `next/og`, in the
app's own typeface, Bricolage Grotesque, fetched from Google Fonts once per
server; when Google cannot be reached it falls back to the plain built-in font.
The picture is made first and shown, then shared or saved with a second tap,
because phones only open the share sheet straight from a tap.

## Collection

Every card has a slot in the album at `/collection` and a medal read straight
off its schedule, so nothing extra is stored:

| Medal  | When                                    |
| ------ | --------------------------------------- |
| Bronze | learned: the card has graduated         |
| Silver | its interval is 21 days or more         |
| Gold   | its interval is 90 days or more         |

Answering Good and Easy moves words up on their own. Again resets the interval,
so a lapsed word drops back to Bronze. When an answer earns a new medal, the
review screen says so.

## Progress

`/progress`, from its tile on the home screen or the More sheet, reads four
things back from the cards and the history. Nothing extra is stored for it.

- **Coming up.** Cards due each day for the next 30 days, as bars, with
  overdue cards in today's. Point at a bar, tap it or use the arrow keys to
  read its day, or open the chart as a table. Words still waiting in Learn
  aren't counted: each one joins review the day after it is learned.
- **How much sticks.** Of the graduated cards that came back in the last 30
  days, the share you still knew: every answer but Again. It is split at three
  weeks apart, the Silver line, into cards still settling and cards well
  known. Most schedules aim for about 90%. Well above that, cards could wait
  longer; well below it, they come back after you have forgotten them.
- **SM-2 or FSRS.** FSRS's predictions against what you remembered over the
  last 90 days, the interval each scheduler gives after a pass, and, while
  SM-2 is in charge, how many cards each would have due in the next 30 days.
  From 100 answers on graduated cards it says whether the predictions fit you:
  a gap within two standard errors counts as chance. The switch and the rate
  to aim for are here, set to SM-2 and 90% until you change them. See
  [FSRS beside SM-2](#fsrs-beside-sm-2).
- **Days you studied.** Half a year, a square a day, shaded against the daily
  goal: none, under half of it, under it, on it, twice it or more.

## Watch & learn

`/watch` plays a YouTube video with its transcript beside it. The line being
spoken is highlighted and kept in view; tap a line's time to jump there. Tap a
word (or select a short phrase like "give up") and a sheet opens with what it
means. Pick the definition that fits, choose a deck, and **Add to deck**. The
card gets the word on the front, the meaning on the back, and the line from the
video as an **example**, which shows under the answer in review and practice.
The new card waits in [Learn](#learn). The video pauses while the sheet is open and carries on when it closes. Words
already on a card are underlined in the transcript. Tapping one opens the
sheet on the deck that has it, with the saved card and **Remove from deck**
in place of the form ("running" finds a card saved as "run" too). Removing
asks first, since the card's review history goes with it.

**The player** is YouTube's official IFrame Player API: free, no key.

**Transcripts** are the hard part, because YouTube has no public API for other
people's captions. They come from, in order:

1. **The saved copy.** Every transcript is stored in MongoDB (`transcripts`,
   one row per video, plus one for your own subtitles if you upload them) the
   first time, so YouTube is asked once per video.
2. **YouTube directly**, free: the same request YouTube's Android app makes,
   then the caption file it links to. Not a documented API, so it can break
   when YouTube changes things. It works from a home connection, but YouTube
   refuses most cloud servers, Vercel included.
3. **Supadata**, a paid service, only when `SUPADATA_API_KEY` is set. It is
   asked only when step 2 was refused or failed, never for a video that simply
   has no captions.
4. **Your own subtitles.** Upload an `.srt` or `.vtt` file, or paste text. It
   replaces YouTube's for that video. Plain text works too, just without times.

Caption fragments are re-cut into whole sentences, since a sentence is what
ends up on the card. A video with several caption tracks shows its English one
(written by a person if there is one), otherwise the best of what it has.

**Meanings** come from an AI model when `OPENROUTER_API_KEY` is set. It gets
the tapped word and its transcript line, and answers with the word's dictionary
form, its part of speech, and one short meaning for how that sentence uses it.
The model is `google/gemini-3.1-flash-lite` unless `OPENROUTER_MODEL` names
another; it is asked not to "think" first and routed to whichever provider is
quickest. Of the small models tried it was the fastest, under a second a word.
A lookup costs about $0.0002.

Without a key, or when the model fails or takes over six seconds, the Free
Dictionary API (dictionaryapi.dev) answers, with Wiktionary as the fallback
when it is down or has nothing, both free and keyless. English only. A clicked
"running" or "cities" finds "run" and "city". When the Free Dictionary fails,
the app skips it for five minutes rather than waiting on its timeout with
every click.

**Pronunciation** comes from one of Google's Gemini voices when
`GEMINI_API_KEY` is set (a free key from aistudio.google.com/apikey). The
speaker sits in the word sheet and on the answer side of every flashcard
(review, practice, Word of the Day). The first tap on a new word asks Google,
which takes two to four seconds, and the clip is trimmed of its silence.
Nothing is saved on the server or in the database: the phone keeps the clips.
The service worker stores each one it gets (about 50 KB a word, up to 2,000
words) and plays it from there on every later tap, after a restart, and
offline, so each phone asks for a word once. A new phone, or clearing the
browser's data, starts again. Within a visit the app also holds clips in
memory, and a tap while a clip is still on its way waits for it rather than
sending another request; on the server, two requests for a word at once share
one call to Google. `GEMINI_VOICE` picks the voice (Kore
unless set; any of Google's 30 prebuilt voices) and `GEMINI_VOICE_MODEL` the
model (`gemini-3.8-flash-lite-tts` unless set). The free tier allows three new
words a minute per model, so when the first is used up `gemini-3.8-flash-tts`
is asked. Without a key, or when Google is out of allowance, slow or down, the
device speaks instead, with the most natural English voice it has: Edge's
"Natural" voices, Chrome's Google voice, Apple's Premium downloads.

## Find a word

`/find` is a chat about your own words. Describe one you can't name ("that
word for knowing something without thinking it through") and the answer
names it, with its card underneath: the word, the meaning, its deck and a
speaker. When none of your cards fit, it says so and gives the English word
you most likely mean.

Then keep talking about it: how to use it, example sentences, whether it's
formal, how it differs from another word. It answers like a tutor, from its
own knowledge of English rather than only what the card says, with bold
words and bullet lists where they help. A word's card shows once, the first
time the word comes up; follow-ups about it get an answer, not the card
again. The earlier messages go along with each question, so "and how is that
different from accurate?" works. If Gemini is overloaded, before an answer or
partway through one, the question is asked up to three times, alternating
with a spare model (`gemini-3.5-flash`); an answer that broke off is taken
down and types out again from the start.

It is laid out like an AI chat app: the conversation scrolls, the box to type
in stays at the bottom of the screen (Enter sends, Shift+Enter starts a new
line), and on phones the tab bar steps aside for it. Answers appear word by
word as they are written, and the chat follows them down unless you scroll
up to read. While one is coming in, the send button becomes a stop button;
stopping keeps what was written so far. Nothing is saved: **New chat**, or
leaving the page, starts fresh.

There is no search index. Every card's word, meaning and example go to a
Gemini model with each question, numbered, and the model answers with its
reply and the numbers of the cards that fit. The answer streams from Gemini
through `POST /find/chat`, which passes the reply on a line at a time as it
grows and sends the cards once it is complete. 130 cards are about 4,500
tokens, so each question costs a fraction of a cent, and on the free tier
nothing. Past about 200,000 characters of cards the examples are left out
to keep it quick. A collection in the tens of thousands of cards would want
a vector index instead (Atlas Vector Search, on the same `cards`
collection).

It uses `GEMINI_API_KEY`, the same free key as the AI voice; without one the
page says how to add it. The model is `gemini-3.5-flash-lite` unless
`GEMINI_CHAT_MODEL` names another. Of the models tried it was the quickest,
about a second a question, and the one that said "not in your cards" rather
than offering a loosely related card.

## Evening reminder

Turn it on from the home screen, per device. Once a day the job at
`/api/cron/reminders` checks today: if the daily goal is not met, today's word
is still waiting, or a boss that can still be beaten has not been fought, every
device gets one notification ("Your 12-day streak ends in 3 hours"), in that
order of importance. On a Sunday that is otherwise done, it brings the week's
recap. Any other day that is already done gets nothing.

It needs three environment variables, made by:

```bash
npm run setup-reminders
```

Add `-- --vercel` to send them to Vercel production as well (needs the Vercel
CLI, linked), then redeploy. Keep the key pair once devices have subscribed: a
new pair cuts them all off.

The schedule is in `vercel.json`: 17:00 UTC, which is 20:00 in East Africa.
Vercel's free plan runs a cron job once a day, at some point within that hour,
which is why there is one fixed reminder time rather than a picker. Change the
hour in `vercel.json` and `REMINDER_UTC_HOUR` together (a test checks they
match). The job authenticates with `CRON_SECRET`, which Vercel sends as a bearer
token, and answers 503 when it is not set.

On iPhone, notifications need the app added to the Home Screen first (iOS 16.4
or later).

On Android the notification shows the app icon in colour, and a small icon in
the status bar. Android keeps only that small icon's shape and paints it white,
so it is its own image, `/icons/badge-96.png`: the card in white with the bolt
cut out, on a clear background. The app icon there came out as a plain white
square.

## Sound

Flips, swipes, combos, level-ups and Blitz all have sound effects. They are
synthesised in the browser with the Web Audio API (`src/components/game/sound.ts`),
so there are no audio files to download, and they work offline. Good, Easy and
Blitz right answers climb a pentatonic scale as a run builds; Again falls
gently rather than buzzing, for the same reason it earns full XP.

The speaker in the header picks one of three packs (Arcade, Bubbly, Crisp) or
turns sound off. The choice is kept per device in `localStorage`. Browsers only
start audio after a tap or key press, and on an iPhone the silent switch mutes
it.

## Installing it on a phone

The app is a Progressive Web App: a manifest, icons, and a small service worker
(`public/sw.js`) that keeps the build files and the AI voice's clips, and shows
an offline page when there is no network. Pages themselves are never cached,
since they hold live data behind the sign-in.

Installing needs HTTPS, so do it from the deployed site, not from `localhost`:

- **Android (Chrome):** menu, then **Install app**, or the install card on the
  home screen.
- **iPhone (Safari):** Share, then **Add to Home Screen**.
- **Desktop (Chrome or Edge):** the install icon in the address bar.

The service worker is only registered in production builds, because in
development it would cache files that hot reload keeps replacing. So in
development the voice's clips last only as long as the browser's own cache.

## HTTP API

For loading cards in bulk from outside the app -- Postman, a script, whatever.

Every request needs the shared secret from `FLASHCARDS_API_KEY` as an
`x-api-key` header (`Authorization: Bearer ...` works too). If the server has no
key configured the API answers **503**, not 200: failing closed means deploying
without setting a key cannot quietly leave an open write endpoint.

`{deck}` below is either the deck's **id or its exact name**, so a batch can be
posted without looking an id up first.

### Create a deck

```
POST /api/decks
{ "name": "English vocabulary" }
```

201 with the new deck, or 409 if the name is taken (the response carries the
existing `deckId`, so a clash is recoverable without another request).

### Add many cards at once

```
POST /api/decks/{deck}/cards
{ "cards": [
    { "front": "hola",    "back": "hello" },
    { "question": "agua", "answer": "water" }
] }
```

- A bare array works too -- the `cards` wrapper is optional.
- `question`/`answer` are accepted alongside `front`/`back`.
- New cards wait in Learn. Add `"known": true` next to `cards` when the words
  are already known, and they skip Learn for review's learning ladder.
- **Valid cards are inserted even when others in the batch are not.** The
  response says what happened to each one, and rejections carry the index of the
  offending entry.
- Fronts already in the deck are skipped, so **re-posting a batch does not
  duplicate it**. A batch that adds nothing answers 200 rather than 201.
- A deck with a **card limit** takes cards in the order sent until it is full
  and counts the rest under `skipped.overLimit`. When the deck was already
  full and nothing went in, the answer is **409** with an `error` naming the
  deck and its limit. `limit` gives the deck's `maxCards` (null for none) and
  how many `cards` it holds after the batch.

```json
{
  "deck":  { "id": "...", "name": "Spanish basics" },
  "added": 2,
  "skipped": {
    "alreadyInDeck": 0,
    "repeatedInBatch": 0,
    "invalid": [{ "index": 2, "reason": "front and back must not be empty" }],
    "overLimit": 0
  },
  "limit": { "maxCards": null, "cards": 2 },
  "cards": [{ "id": "...", "front": "hola", "back": "hello" }]
}
```

### Read a deck back

```
GET /api/decks            list decks with ids and counts
GET /api/decks/{deck}/cards
```

Cards created through the API are ordinary new cards: they wait in Learn like
any other, or with `"known": true` enter the learning ladder on first review.
The API, the paste import, the
"Add a card" form and the watch screen's word sheet all go through the same
insert path in `src/lib/cards.ts`, so validation, de-duplication and the card
limit behave identically whichever one you use.

## Importing

The deck page has two ways in: **Add a card**, with separate Question and Answer
fields for typing one at a time, and **Import many** for a paste or a file. For
bulk loading from outside the app, see the HTTP API above.

Paste one card per line, front and back separated by a tab (or comma, semicolon,
pipe). A line containing a tab is always split on the tab — that is what a
spreadsheet paste gives you. Quoted CSV fields are honoured, `#` lines are
ignored, and anything unusable is reported with its line number rather than
silently dropped. Fronts already in the deck are skipped, so re-pasting a list
is harmless. Imported words wait in Learn; tick **I already know these** to
send them straight to review instead.

**Card limit.** A deck can cap how many cards it holds: set **Card limit** in
its settings to a whole number, or leave it empty for no limit (the default,
and what decks from before the setting read as). The deck page and the home
screen show the count against it, like "48 / 50 cards". A full deck turns new
cards away with a message saying so, whichever way they come in; an import
adds what fits and says how many were left out. Lowering the limit below what
a deck already holds keeps every card ("120 / 100 cards"), and the deck takes
no new ones until it is back under.

An optional third column is the card's example sentence, shown in italics under
the answer. Start the back with the part of speech in brackets and the review
card shows it as a label:

```
curb | (verb) To limit or reduce something unwanted. | I am trying to curb my late-night snacking habit.
```

## Signing in

The web app is behind one account, held by [Clerk](https://clerk.com). There is
no user collection and no document names a user: the app has one owner, and
Clerk's **Invite-only** access mode (`restricted` in the API) means nobody else
can make an account. Why
it is built this way is in
[docs/adr/0001-clerk-holds-the-account.md](docs/adr/0001-clerk-holds-the-account.md).

Put the two keys from the Clerk dashboard's **API keys** page in `.env.local`,
and in Vercel's environment for the deployed app:

```
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_...
CLERK_SECRET_KEY=sk_...
```

The publishable key is read at build time, so redeploy after changing it.

In the Clerk dashboard, keep the **Access mode** page on **Invite-only** and add
yourself under **Users**. Anyone the instance lets in sees all the data, so that
setting is part of the app's security.

There is no sign-in page. Signed out, every private page shows Clerk's sign-in
form under a "Welcome back" heading, and signing in there leaves you on that
page. The form keeps its steps in the URL's `#`, so it needs no route of its
own. The **Sign in** pill in the top right opens the same form in a modal, which
is how you sign in from a public page like How to play. Signed in, the same
corner holds your avatar, with your name beside it on wider
screens, and a menu: Your week, Collection, How to play, Manage account, Sign
out. On phones it sits fixed in the corner and steps aside on the full-screen
games, like the tab bar. The old `/login` address redirects to the home screen.

The live app runs on Clerk's development instance (`pk_test_...`), which shows a
small "Development mode" badge under its forms. A production instance needs a
custom domain; `*.vercel.app` does not qualify.

### Where the check happens

Next to the data, not in front of it:

- **`src/proxy.ts`** is a bare `clerkMiddleware()`. It lets Clerk read the
  session on every request and decides nothing about access. It is `proxy.ts`,
  not `middleware.ts`: Next 16 renamed the convention, and a `middleware.ts`
  here does nothing at all.
- **`currentUserId()`** (`src/lib/current-user.ts`) is the only way server code
  learns who is signed in: `(await auth()).userId`, or `null`. Nothing reads a
  user id from a request body.
- **Every private page** calls it first and shows the sign-in screen on `null`,
  before touching the database. A check in the layout would not do, since
  layouts do not re-render on every navigation.
- **Every Route Handler** that serves your data (`/api/speech`, `/find/chat`,
  `/recap/image`) answers **401** on `null`.
- **Every Server Action** calls `requireSession()` first, which throws on
  `null`. Actions are POST endpoints reached by id, so no path matcher would
  cover them.

Client code that needs the user id reads it from Clerk's `useAuth()`.

Clerk's forms and menus use its shadcn theme. `globals.css` points shadcn's variable
names (`--card`, `--primary`, ...) at the app's own colours, and puts Clerk's
styles in a `clerk` CSS layer below Tailwind's utilities, so the classes passed
to the account button win.

### The HTTP API and the cron job are separate

`/api/decks/**` never has a session: it is called from Postman and scripts
with no browser cookie. It keeps its own `x-api-key` check against
`FLASHCARDS_API_KEY` and fails closed: no key configured means **503**, never
200. Clerk's own API keys are not accepted there, which is why the API-keys tab
is hidden in Manage account.

`/api/cron/reminders` is called by Vercel Cron and checks `CRON_SECRET`
instead.
