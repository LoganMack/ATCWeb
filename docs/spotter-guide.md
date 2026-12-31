# Spotter Guide pictures

The Spotter Guide shows each driver's car wearing the livery they uploaded for the picked season. iRacing draws the pictures, so they are made on a PC with iRacing open, not on the website.

## How it works

1. A driver uploads a livery under **My Profile → Liveries**, and picks its season and car. A driver can have up to four liveries in each season, for any cars, and can name them. One is always active: the first uploaded, until they press **Set Active** on another. The active livery is the one the lists show. An Admin can do all of this for any driver under **Liveries by Season** on the driver's admin page. For a driver without an account, the liveries are kept with the driver, shown on the guide, and handed to their account when one is linked.
2. `npm run spotter` asks the site which pictures are missing or out of date.
3. For each one it downloads the paint, has the iRacing app draw the car, and sends the picture to the site.

The number is drawn as the driver has it, so 04 is drawn as 04. Every livery with a car is drawn, so switching the active one or renaming one needs no new picture. A picture is made again when the livery's car or the driver's number changes, including only its leading zeroes. The old one stops showing straight away. Drivers who hide their name get no picture; one already made leaves the site straight away, but its file can still be opened by its direct address until the next `npm run spotter` removes it. The paint files stay private.

## Set up once

1. Make a long random key, for example with a password manager.
2. Add it to the site as a secret and paste the key when asked: `npx wrangler secret put SPOTTER_TOKEN`.
3. On the PC that has iRacing, install the project (`npm ci`) and set the same key as the environment variable `SPOTTER_TOKEN`.

The key can only list and save these pictures. Never commit it. To revoke it, change the secret.

## Make the pictures

1. Open the iRacing app and sign in. No session is needed.
2. Run `npm run spotter`.

It prints a line per car and can be run as often as you like. Set `SPOTTER_SITE` to use another address, such as a local site.

## If something fails

| Message                                       | What to do                                                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Couldn't reach iRacing                        | Open the iRacing app, sign in, and run it again.                                                           |
| The site refused SPOTTER_TOKEN                | The key on this PC and the Cloudflare secret differ.                                                       |
| iRacing could not read the paint file         | The driver's .tga is damaged or the wrong format. Ask them to export it again (24 or 32-bit, 2048 x 2048). |
| iRacing sent a … picture instead of 508 x 272 | iRacing changed its picture tool. Update `scripts/spotterCarsLib.mjs`.                                     |

iRacing does not document this picture tool, so an iRacing update can break it. Pictures already made keep working. Spec maps are not used.

## The page

`/spotter-guide` lists every driver who has a car number and is not Inactive. A driver whose active livery is not drawn yet is shown in a plain version of its car, and one with no livery in a plain version of the series car they last raced, both from `public/images/spotter/`. Opening a driver shows each of their drawn liveries in turn, the active one first, with its name under it. The Teams view uses the season's team rosters and logos.

The Season filter opens on the current season (`?season=18` opens another). A past season lists everyone who raced in it or has a livery for it, Inactive drivers included, with their number, class, team and last car of that season.
