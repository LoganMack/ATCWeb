# Spotter Guide pictures

The Spotter Guide shows each driver's car wearing their active livery. iRacing draws the pictures, so they are made on a PC with iRacing open, not on the website.

## How it works

1. A driver uploads a livery under **My Profile → Liveries**, picks its car and sets it active.
2. `npm run spotter` asks the site which pictures are missing or out of date.
3. For each one it downloads the paint, has the iRacing app draw the car, and sends the picture to the site.

A picture is made again when the driver changes their active livery, car or number. The old one stops showing straight away. Drivers who hide their name get no picture. The paint files stay private.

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

`/spotter-guide` lists every driver who has a car number and is not Inactive. A driver with no livery picture is shown in a plain version of the series car they last raced, from `public/images/spotter/`. The Teams view uses the current season's team rosters.
