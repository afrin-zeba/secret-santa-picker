# 🎁 Secret Santa

A cozy little Secret Santa app for friend groups. The organizer types in names, the app draws who gives to whom, and everyone gets their own private invite. From there people can see their giftee, write wishlists, message each other anonymously, take a gift vibe quiz, play Christmas bingo, guess their Santa, and see the big reveal.

**Try it:** https://find-your-santaclaus.netlify.app/

---

## Features

### 1. Set up and draw names
Anyone can start a group. The organizer enters 3 to 30 names, a budget and the gift swap day, then hits **Draw names**. The draw is one big circle, so nobody gets themselves and no two people just swap.

![Setup page](docs/screenshots/setup.png)

### 2. Organizer page
After the draw, the organizer gets a private page (bookmark it, because its link is the only way back in). From there they can:
- Copy each person's invite or send it on WhatsApp
- See who has opened their link, written a wishlist, taken the quiz and guessed
- Rename, add or remove people, and replace a lost invite
- Change the budget and date
- Open guessing early, reveal all Santas, or start over

![Organizer page](docs/screenshots/organizer.png)

**Changing the group after the draw:** adding or removing someone gives just one other person a new giftee. Their gift wraps itself again to tell them, and their old chat is cleared. Everyone else keeps their giftee. Changes stop once the Santas are revealed.

### 3. My gift: unwrap your giftee
Each invite works once, then turns into a private link that the organizer never sees. Each person saves theirs with **Copy my private link**, then taps the gift tag to find out who they're shopping for.

| Before unwrapping | After unwrapping |
|---|---|
| ![Wrapped gift](docs/screenshots/gift-wrapped.png) | ![Unwrapped gift with wishlist and chat](docs/screenshots/gift.png) |

On the same tab:
- **Their wishlist**, plus gift ideas based on their quiz vibe
- **Ask them something**: an anonymous chat with your giftee, signed "Your Santa"
- **Your wishlist** and **Notes from your Santa**, where you can reply to whoever is shopping for you
- **Who's in**: who has joined and what they've filled in

### 4. Gift vibe quiz
Five quick questions give each person one of ten vibes (Cozy Hermit, Snack Goblin, Sparkle Elf and more). Everyone can see each other's vibes, and your Santa gets gift ideas that match yours.

| Taking the quiz | Your result |
|---|---|
| ![Quiz](docs/screenshots/quiz.png) | ![Quiz result](docs/screenshots/quiz-result.png) |

### 5. Guess your Santa
Guessing stays locked until gift swap day so nobody spoils the surprise. The organizer can open it early. Once it opens, each person picks who they think their Santa is and can change their guess until the reveal.

| Before swap day | On swap day |
|---|---|
| ![Guessing locked](docs/screenshots/guess-locked.png) | ![Guessing open](docs/screenshots/guess.png) |

### 6. Christmas bingo
A 3×3 card of festive tasks ("Watched a Christmas movie", "Wrapped your Secret Santa gift"...). Each person's card is shuffled differently and kept private. The first people to fill the whole card show up in the **Bingo race**.

![Christmas bingo](docs/screenshots/bingo.png)

### 7. Scores and the big reveal
When the organizer hits **Reveal all Santas**, the Scores tab shows who had whom, one by one or all at once, and a leaderboard:
- **Sherlock** (+3): you guessed your own Santa correctly
- **Sneaky Santa** (+1): your giftee guessed wrong about you

![Scores and reveal](docs/screenshots/scores.png)

---

## Make it your own

### Deploy to Netlify
1. Fork or clone this repo.
2. On [Netlify](https://app.netlify.com/), choose **Add new site → Import an existing project** and pick your repo.
3. Leave the build settings alone. `netlify.toml` already says to publish `public/` and to use `netlify/functions/`.
4. Deploy. Netlify Blobs works on its own with no keys or setup.
5. Open your site, fill in the names and draw. You land on your organizer page, so **bookmark it**.
6. Send each person their invite from the organizer page.

### Run it locally
You need Node 22.12 or newer.

```bash
npm install
```

```bash
node dev-server.mjs
```

Then open http://localhost:8888. The local server runs the same API but saves data to `.local-store.json` (gitignored) instead of Netlify Blobs. 

Run the tests with:

```bash
npm test
```


## Project layout

```
public/index.html            the whole front end (HTML, CSS, JS in one file)
public/fonts, house.webp     fonts and artwork
netlify/functions/api.mjs    the single /api endpoint (draw, invites, group changes, wishlists, chat, quiz, bingo, guesses, reveal)
dev-server.mjs               local server that uses a JSON file instead of Netlify Blobs
local-store.mjs              stand-in for Netlify Blobs, used by the local server and tests
test/                        API tests
netlify.toml                 Netlify publish and functions settings
docs/screenshots/            images used in this README
```

## License

[MIT](LICENSE). The fonts in `public/fonts` have their own licenses. The artwork in `public/house.webp` is not covered by this license.
