<p align="center">
  <img src="brand/readme/banner.svg" alt="Scoop: a market intelligence analyst you text on iMessage." width="100%">
</p>

Scoop gets to know your company the way a person would on a first call. Then it watches how real people, the press and AI answer engines talk about you and your rivals, and texts you only when something needs a decision.

It's built on [Keiki](https://onkeiki.com) (iMessage) and [Monid](https://monid.ai) (data), and runs on Cloudflare Workers.

## The subscription it kills

Brand monitoring is sold as a monthly seat. [Brand24](https://brand24.com/prices/) costs $249 to $699 a month billed monthly (Individual to Business), and it caps you at 3 to 25 keywords. Scoop has no subscription: you pay for the data and model calls a scan uses. Brand24 covers more sources, languages and history, so Scoop doesn't claim parity. It answers a different question: what should I do about this? [SCOPE.md](SCOPE.md#6-competitors-and-pricing) has the full comparison.

## The idea: decisions, not mentions

Brand monitoring tools give you a feed of keyword hits and a dashboard you stop opening by week two. Scoop tracks **perception** instead. That means four things:
- how people feel about you,
- who is switching to you or away from you,
- who is doing the talking (customers, prospects, vendors or press),
- which product ChatGPT names when your buyer asks.

You never set up keywords. Scoop works out the searches from what you sell, who buys it and who you lose to.

Every finding answers three questions (what happened, why it matters, what to do) and comes with a source link:

```
🎯 a prospect asked for a mailgun alternative for specific industries
why: someone is actively leaving a competitor and shopping now, a direct win chance
do: comment on the thread with how resend handles their industry's deliverability
https://www.reddit.com/r/email/comments/1yhmm7t/mailgun_alternative_for_specific_industries/
```

## What it does

- **Gets to know you, one question at a time.** It asks your name, what you're building, how you beat your competitors, who you lose deals to and what keeps you up at night. When you send your site, it reads it and guesses your buyer in the same reply. Before it watches anything, it plays your ideal customer back to you and asks "sound right?".
- **Watches** reddit, news, the web and X for you and your rivals.
- **Asks the AI engines.** It puts your buyer's questions to ChatGPT, Perplexity and Google's AI Overview, and tracks who they name.
- **Texts findings, one per bubble:**

  | emoji | finding |
  |---|---|
  | 🚨 | your customers complaining or leaving |
  | 📉 | sentiment about you sliding |
  | 🎯 | a rival's customers leaving: your opening |
  | 🙋 | buyers asking which product to pick |
  | 🔥 | a rival suddenly getting far more attention |
  | 🤖 | AI engines naming a rival, missing you, or ranking you first |
  | 💚 | people recommending you |
- **Shows receipts.** Reply "show me proof" in a finding's thread and the sources come back in that thread.
- **Answers questions in plain chat**, like "how are people seeing us lately?" or "anyone switching away from sendgrid?".
- **Sends a weekly report when you agree to it.** Once you confirm your profile, Scoop plays back what it will watch and proposes Monday 9am your time. Say yes, pick another day or time, or say no. The report is one text with a link to a page that covers sentiment, share of voice, top findings, AI visibility and the play for the week.
- **Texts first only when it matters.** When a background scan finds something a decision model says needs a move this week, Scoop texts that one finding with one link. It never texts at night, keeps to a small daily cap and never sends the same finding twice. You can say "less", "more" or "pause" at any time.
- **Texts like a person.** Replies are a few short bubbles with one question at most, paced so they don't land as a wall. Long material goes on the report page.

## How it works

<p align="center">
  <img src="brand/readme/how-it-works.svg" alt="How Scoop works: iPhone to Keiki to a Cloudflare Worker that chats on OpenCode models and keeps state in D1. The Worker starts scans on a Queue (self-ticking every 30 minutes). Scan jobs pull reddit, news, web, X and AI engine answers from Monid, tag and write findings with OpenCode, store them in D1, and send a notice through Keiki so Scoop can text first." width="100%">
</p>

1. **Conversation.** Scoop is a Keiki agent in external harness mode. Keiki pushes each iMessage turn to a Cloudflare Worker, which runs its own model loop on OpenCode models. Replies go back as separate bubbles, with typing indicators, tapbacks and threaded replies. Each turn has a hard time budget, so a slow model never leaves you hanging.
2. **Scans.** Scans run as background queue jobs, in phases:
   - a warm pass while you're still answering questions, so the first finding is ready when you say yes;
   - a fast pass;
   - an AI engine check, about once a day;
   - a deeper pass.

   Every outside fact comes from a Monid call: reddit, news, web search, X, ChatGPT, Perplexity and Google AI Overview.
3. **Understanding.** A fast model tags each mention with relevance, sentiment, intent (asking, complaining, switching, recommending, comparing or announcing), theme, and who is talking (customer, prospect, vendor or press).
4. **Detection.** Plain code compares the last 48 hours with the 30 days before. It finds leaks, openings, buyer demand, rival spikes, sentiment drops and shifts in AI answers. Only real people count as unhappy customers or fans, never vendors or press. When the same accounts keep recommending something, Scoop flags it as "may be seeded" and labels that as an inference.
5. **Writing.** A model turns each cluster into what happened, why it matters to your buyer and what to do. It uses only the evidence and what you told Scoop about your edge. The code adds the link.
6. **Delivery.** Findings arrive in the reply, or later through Keiki notices when Scoop texts first. Quiet hours, daily caps and a decision model gate every text you didn't ask for. The weekly report is built from stored numbers, never by the model.

## Business use cases

- **Founders and small teams without a marketing analyst.** Find out when a buyer is shopping, a rival is slipping or your customers are unhappy, without opening a dashboard.
- **Competitive sales.** Catch prospects asking for alternatives to a rival, and reply while they're still deciding.
- **Churn early warning.** Spot customers who complain or say they're switching before it shows up in revenue.
- **AI search visibility (AEO/GEO).** See whether ChatGPT, Perplexity and Google's AI Overview recommend you or a rival when your buyer asks, and track it over time.
- **Launches and announcements.** Watch how your launch, a rival's launch or a news story lands with real people, not just the press.
- **Brand reputation.** Sentiment, themes and share of voice against named rivals, in a weekly card report.
- **Agencies and consultants.** A quiet analyst for each client that texts only when that client needs to make a call.
