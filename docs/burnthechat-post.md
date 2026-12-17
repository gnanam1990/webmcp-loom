# Burn The Chat post draft: WebMCP Loom "Ask the planner"

Status: draft for the OpenUI "Burn The Chat" buildathon. Not posted. The
co-owners review it before anyone posts it.

## One line

Ask a Japan trip planner a question and get a real, clickable trip view back
instead of a paragraph, built with OpenUI and safe to act on.

## The problem

A chat answer about a trip is a wall of text. You still have to find the
flight, check the price, work out if it fits your budget, and copy it onto
your plan by hand. Worse, a model that writes the numbers can get them wrong.

## What we built

WebMCP Loom is a shared trip board that people and agents edit through the
same tools. We added an "Ask the planner" panel:

- You ask "Plan Kyoto and Osaka under my budget", "Am I over budget?" or
  "Cheapest flight to Tokyo".
- The browser reads your trip with the app's read-only tools. Code works out
  every price, night and budget figure.
- The model answers in OpenUI Lang. It only chooses which trip views to show
  and in what order: budget meter, flight options, stays, activities, a day
  list, and one suggested change.
- The page checks the answer with OpenUI's parser before it shows anything.
  Unknown components, unknown ids, links, numbers the model made up, or extra
  actions are all rejected.
- The suggested change has one button: "Review in the approval dialog". It
  goes through the same approval dialog and revision check as the app's
  agent. If the board changed in the meantime, nothing is staged.

## Why it is safe

- The model never sees a key and never writes a number you see.
- Writes only happen after a person approves them in a visible dialog.
- `bookingEnabled` is always `false`. Nothing is ever booked or paid.
- With no key, or if anything fails, the panel shows a code-built layout and
  says so. It never pretends.

## Honest limits

- The live path is tested against a fake streaming provider, not a real model.
- The key proxy runs only in the Vite dev and preview servers. A static deploy
  shows the replay layout.
- The trip data is synthetic.

## Try it

```bash
npm ci
cd apps/travel-showcase
npm run dev
```

Then press one of the three example questions under "Ask the planner".

## Team

Gnanasekaran, Anandh and Vasanth.
