# Chess Coach

A free chess trainer for Android and the browser. It reviews your own games, finds the mistakes you keep making, and gives you puzzles that target them. Most of all, it tries to teach you **how to think** about a position.

<p>
  <img src="docs/why.jpg" width="240" alt="A solved puzzle with a plain explanation of why Kh8 works and why Bxe6 does not">
  <img src="docs/score.jpg" width="240" alt="A puzzle with the threat score open: you 1, them 1">
  <img src="docs/review.jpg" width="240" alt="Game review with accuracy and the rating each side played like">
</p>

## Why I made this

This started with my frustration with game review on chess.com. Then I looked at other apps, and none of the ones I tried helped me think through a puzzle. They tell you that a move is right. They don't tell you *why* it works, or why the move you wanted to play doesn't.

This one does.

## What it does

- **Explains puzzles.** After each one you see why the right move works and why your move didn't, in plain words, with the moves that prove it.
- **Teaches a way of thinking.** Three buttons help you while you solve:
  - *Targets*: their king's escape squares and undefended pieces.
  - *Threat score*: your threats against theirs. You want to reach 2–0.
  - *What stops it*: what blocks each threat that almost works.
- **Trains your weaknesses.** Ten puzzles a day, chosen from your own mistakes and from 15,000 Lichess puzzles that match them.
- **Reviews your games.** Import from chess.com or Lichess by username, or paste a PGN. You get move labels, accuracy, an estimate of the rating you played like, and the habit to work on.
- **Stays on your device.** Stockfish runs on your phone. There is no account, no ads and no server. The app only goes online to download your public games and extra puzzles.

The thinking aids look one move ahead and the explanations are generated from engine lines, so they can miss deeper ideas. If one reads wrong, please open an issue with the position.

New chess.com games can take minutes or hours to appear, because chess.com updates its public game feed with a delay.

## Install it

Download the latest APK from [Releases](https://github.com/casual-coderr/chess-coach/releases/latest) on your Android phone and open it. Android may ask you to allow installs from your browser. If you'd rather build it yourself, read on.

## Build it from source

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npm install
npm run dev
```

Open the address it prints. That is the whole app, running in your browser.

### Android

You also need JDK 21 or newer, with `JAVA_HOME` pointing to it, and the Android SDK. [Android Studio](https://developer.android.com/studio) installs both. Tell the build where the SDK is with the `ANDROID_HOME` environment variable, or with a file `android/local.properties` containing `sdk.dir=/path/to/Android/Sdk`.

```sh
npm run android:apk
```

This creates `ChessCoach.apk`. Copy it to your phone and open it to install. Android 8 or newer is required. It is a debug build signed with your own computer's key, so it can't update a copy that was built on another computer. Back up your data in Settings before you switch.

### Other commands

| Command | What it does |
| --- | --- |
| `npm test` | Runs the tests |
| `npm run build` | Builds the web version into `dist/` |
| `npm run pack -- lichess_db_puzzle.csv.zst` | Rebuilds the puzzle pack from the [Lichess puzzle database](https://database.lichess.org/#puzzles) |

### Publishing a release

GitHub Actions builds the APK and publishes it when you push a version tag.

1. Once per repository, add a secret called `SIGNING_KEYSTORE_BASE64` under Settings, Secrets and variables, Actions. Its value is your `.android/debug.keystore` file (in your home folder) encoded as base64. Keep using the same key, or phones will refuse the update.
2. For each release, raise `versionCode` and `versionName` in `android/app/build.gradle` and commit. Then tag that commit with the same version and push the tag:

```sh
git tag v2.3
git push origin main v2.3
```

## Make it yours

It's free, so change whatever you like.

| To change | Edit |
| --- | --- |
| Board colours | `--sq-light` and `--sq-dark` at the top of `src/style.css` |
| App colours | The other colours in the same place |
| Pieces | The SVG files in `public/pieces/` |
| Coaching advice | `TAGS` and `THINKING_STEPS` in `src/coach.js` |
| Puzzle explanations | `src/why.js` |
| Threat score and targets | `src/ledger.js` |
| Rules for brilliant, great and other labels | `src/analysis.js` |

## Suggestions welcome

Feature ideas, improvements, bug reports and pull requests are all welcome. Open an issue and tell me what would help you. For code changes, please run `npm test` first.

## Licence

[GPL-3.0-or-later](LICENSE). You can use, change and share this freely. If you share a changed version, you must share its source code under the same licence, so it stays open for everyone.

It includes work by others, listed in [THIRD_PARTY.md](THIRD_PARTY.md). Not affiliated with Chess.com or Lichess.
