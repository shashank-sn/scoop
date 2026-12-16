# scoop: scope document

the day-zero plan. what shipped is in README.md, and some of this (X off, no AI visibility in v1) changed during the build. working name. written 2026-12-16, and prices and features were read on that date and can change.

## 1. what scoop is

scoop is a market intelligence agent that lives in iMessage. you send it a brand name or a company url, and it works out what you sell and who buys it, asks you to correct the guess, and then watches brand mentions and competitors for you.

the output is a decision, so each finding says what happened, why it matters to your buyer, and what to do next. a list of mentions is what existing tools already give, so it isn't the product.

scoop is a full product, and the Monid and Keiki hackathon is its first public release, not its limit.

## 2. the problem

a small team wants to know three things. who's talking about us? what did competitors change? where can we act this week?

answering them today takes manual checking. one founder wrote on reddit that they check competitor pricing pages by hand, take screenshots and try to remember last week, and that they learned about a competitor's price drop [from a customer who almost churned](https://www.reddit.com/r/Tech4LocalBusiness/comments/1vcb4ry/how_do_you_actually_keep_track_of_what/).

## 3. how people solve it today

these are the jugaad methods, the homemade fixes people build when no tool fits.

| method | what it looks like | where it breaks |
|---|---|---|
| manual checking | opening pricing and changelog pages, searching reddit by hand | it's slow, and changes are found late |
| screenshots and spreadsheets | [a sheet updated by hand](https://www.reddit.com/r/startups/comments/1x36imj/how_do_you_keep_track_of_what_competitors_do_in/) | it goes stale when the team is busy |
| Google Alerts | free keyword emails | users report [missed and late mentions](https://www.reddit.com/r/SideProject/comments/1rz1k9z/i_built_a_google_alerts_replacement_because_it/) |
| F5Bot and keyword alerts | email on each keyword hit | [noise](https://www.reddit.com/r/buildinpublic/comments/1ty9xxr/does_anyone_actually_use_keyword_matchers_like/), and no sense of intent |
| n8n workflows | a scheduled scrape and an [emailed report](https://www.reddit.com/r/n8n_ai_agents/comments/1trv3ms/i_automated_competitor_research_with_n8nheres/) | someone has to build and repair it |
| Claude skills and saved prompts | a skill that [summarizes recent talk about a topic](https://www.reddit.com/r/SocialMediaMarketing/comments/1yjyr7e/claude_skills_for_social_media_which_ones_are/) | it runs only when you remember to ask, and keeps no history |

posts from sellers of competing tools are mixed into these threads, so we should probably treat them as signals and not as a survey.

## 4. a worked example: Ellora

Ellora is an AI writing editor that checks drafts against a team's voice. it's a good test case, because its buyers already have homemade versions of it.

people describe these fixes for AI-sounding drafts:

- long lists of banned words in custom instructions.
- big blocks of past writing pasted in as reference.
- a folder of old client work connected over MCP.
- a personal brand voice skill, with a few good posts saved as examples.
- a manual last pass, which one poster put at [almost two hours per piece](https://www.reddit.com/r/ChatGPTPro/comments/1yijkhd/).

so the rival for Ellora is often a default prompt set that the buyer wrote, not another company. scoop has to see that, so it tracks the workaround as a competitor, records what people complain about in it, and reports when a new tool starts to replace it.

our one-week test on Ellora found a direct rival inside reddit comments, and none of our search queries returned it by name. reddit comment search then returned 21 comments naming it from 20 accounts since 2026-11-10. the account that opened one thread asking for a fix had already recommended that rival a week earlier. this looks like seeding, but it's an inference and not proof.

## 5. positioning

**for** founders and small marketing teams **who** check competitors and mentions by hand, **scoop is** a market intelligence agent in iMessage **that** tells them what changed and what to do. unlike alert tools and saved prompts, it reads the whole thread, remembers last week and filters by your ideal customer.

| they use today | what scoop adds |
|---|---|
| manual checks and spreadsheets | it runs on a schedule and keeps page history |
| keyword alerts | it filters by buyer and intent, and reads replies and comments |
| saved prompts and skills | memory, scheduling and evidence links |
| n8n workflows | there's nothing to build or repair |
| dashboard tools | a short brief in the app that's already open on your phone |

setting up from a url is not a difference, because [Syften](https://syften.com/) and [Octolens](https://octolens.com/pricing) already do it.

## 6. competitors and pricing

### Brand24

[Brand24's pricing page](https://brand24.com/prices/) lists these plans, in US dollars per month.

| plan | monthly | billed annually | keywords | mentions per month | updates |
|---|---|---|---|---|---|
| Individual | 249 | 199 | 3 | 2K | every 12 hours |
| Team | 349 | 299 | 7 | 10K | hourly |
| Pro | 499 | 399 | 12 | 40K | realtime |
| Business | 699 | 599 | 25 | 100K | realtime |
| Enterprise | | from 1,499 | custom | custom | realtime |

there's a 14-day trial, and the API is a 149 dollar monthly add-on on Business.

Brand24's features, and what we plan:

| Brand24 feature | scoop v1 | later |
|---|---|---|
| mention tracking with boolean filters | reddit, news, web | X, more sources |
| [sentiment](https://brand24.com/features/sentiment-analysis/): positive, negative, neutral, six emotions, four attitudes, manual correction | positive, negative, neutral, plus buyer intent. you correct it with a tapback or reply | emotions, more languages |
| spike and event detection (Pro and above) | spike note in the brief | instant alert |
| AI brand assistant chat (Pro and above) | the whole product is a chat | |
| weekly AI insights report (Pro and above) | daily or weekly brief | exportable report |
| share of voice and influence score | count by brand | scored share of voice |
| AI visibility across chat assistants (add-on) | no | yes |
| demographics, ad value, mobile app, API | no | API |

Brand24 is far ahead on sources, languages and history, so we don't claim parity.

### others

| tool | what it does | entry price |
|---|---|---|
| Syften | keyword monitoring with AI filtering | 29.95 dollars |
| Octolens | AI relevance scoring and intent tags | 159 dollars, billed annually |
| Visualping | page change alerts | free, then from 14 dollars |
| Crayon and Klue | competitor tracking and sales battlecards | it's sales-led. third-party estimates run from about 12K to 47K dollars a year |

## 7. pricing: pay as you go

scoop charges for use, and there's no subscription to the product.

data costs from Monid are small, and our Ellora test cost about 0.05 dollars. here are the listed prices per call:

| call | price in dollars |
|---|---|
| reddit post search | 0.00015 |
| reddit comment search | 0.00188 |
| X post search | 0.00188 |
| news search | from 0.0005 |
| web search, 10 results | 0.002 |
| page to text | 0.002 |

an estimated daily sweep of 5 post searches, 3 comment searches, 10 pages, 2 web and 2 news searches costs about 0.03 dollars, or near 1 dollar a month. model cost depends on the key we'll receive.

these are the proposed customer prices, to be tested with users:

| action | price in dollars |
|---|---|
| setup and first brief | free |
| daily or weekly brief | 0.25 |
| "check now" | 0.10 |
| deep dive on one competitor or thread | 0.50 |

a dedicated iMessage line is the real fixed cost: [Keiki lists it](https://onkeiki.com/pricing.md) at 300 dollars a month on Starter, 150 on Pro and 99 on Max. at 0.25 dollars a brief, a 300 dollar line needs 1,200 paid briefs a month before anything else is paid. so v1 runs on the shared line, where the user texts first.

## 8. the conversation

the product should feel like a sharp colleague who's good at texting. these examples use an invented brand.

**onboarding**

```
You:    acme.example
Scoop:  [typing]
        Looks like Acme sells invoicing for freelancers.
        Who buys it most?
        [poll] Solo freelancers / Small agencies / Both / Neither
You:    [votes] Small agencies
Scoop:  Got it. I'd watch these three competitors.
        Anyone missing?
```

**the brief**

```
Scoop:  Morning. 2 things worth your time, 14 I skipped.

        1. A competitor raised its entry plan.
        Why: your buyers are price shopping.
        Do: post your price comparison this week.

        Reply 1 for proof, 2 for a draft reply.
You:    [dislikes the message]
Scoop:  Noted. Less pricing news, or was this one wrong?
```

**iMessage features we use**

| feature | use | line needed |
|---|---|---|
| polls | confirm buyer, competitors and schedule | poll-capable lines, with a numbered text fallback |
| tapbacks, received | like or dislike trains relevance | it's to be tested on our line |
| tapbacks, sent | acknowledge a request without a message | it's to be tested on our line |
| threaded replies | keep each finding's follow-up together | it's to be tested on our line |
| typing indicator | show that a check is running | it's to be tested on a real phone |
| files and images | weekly report and page screenshots | it's to be tested on our line |
| group chats | a team reads and votes together | compatible lines, enabled first |
| app cards | a tappable brief card | Instant lines only |
| voice notes | spoken weekly summary, later | Instant lines only |
| message effects | one, for a big win only | it's to be tested on our line |
| contact card | save scoop as a contact | Instant, Standard and on-request lines |

messaging rules shape the design quite a lot. on a line that can text first, Keiki allows 2 sends to a person who never replied and 3 after their last reply, so a brief is one turn, short, and ends with something to reply to. scoop stops when asked.

## 9. how the intelligence works

1. collect from each source.
2. remove duplicates and syndicated copies.
3. score each item against the buyer profile.
4. read the whole thread for items that pass, including comments.
5. pull out product names, then search each one.
6. flag repeated accounts and repeated wording as possible seeding.
7. tag sentiment and intent: asking, complaining, switching, recommending.
8. compare each competitor page with the stored snapshot.
9. write the brief, with a source link for every claim.

rules: there's no claim without a link. inference is labelled as inference, and a quiet week gets one short message and no filler. scoop drafts replies but never posts them, and the drafts say who the writer works for.

## 10. scraping plan for X and reddit

each source is a separate adapter with one interface: search, fetch thread, normalize. adapters can be turned on per workspace.

| source | Monid endpoint | use |
|---|---|---|
| reddit posts | litescrape /reddit/search | daily sweep |
| reddit comments | scrapecreators /reddit/search | follow up on names |
| reddit thread | context.dev /web/scrape/markdown | read in full |
| X posts | scrapecreators /twitter/search-posts, with sft /free/x/search as an option | mentions and competitor posts |
| news and web | search1api /promo/news, context.dev /web/search | coverage |

update, 2026-12-16: the X adapter is **on in the hackathon demo** by the owner's decision, knowing the organizers asked builders to avoid X scraping projects. `SCOOP_SOURCES=reddit,news,web` turns it off. third-party scraping of X and reddit carries terms of service risk, so we'll review it before charging money, keep only public content, store links and excerpts, and do not build profiles of private people.

## 11. architecture and tools

| part | choice |
|---|---|
| iMessage | Keiki, in external harness mode, so our server runs the model loop |
| data | Monid, pay per call |
| backend | Cloudflare Workers for the webhook, D1 for storage, Cron Triggers for schedules, Queues for sweeps |
| model | it's set by the OpenCode key we'll receive |
| computer use | Agent37, only for pages that need a real browser. it's not in v1 |

stored data: workspace, buyer profile, competitor, source item, page snapshot, finding, feedback and usage charge.

Keiki lets you bring your own model key on Pro and above. running our own loop through the external harness should not need that, i think, but this is an inference, so we'll test it on day one.

## 12. the OpenCode key and testing

we'll receive an OpenCode key, and it decides the model, the testing setup and other details that stay open until then:

- which plan the key is. [Zen](https://opencode.ai/docs/zen/) is pay as you go. [Go](https://opencode.ai/docs/go/) is a subscription designed mainly for coding agents, so we'll check that our use fits.
- which models it can call, and their prices and limits.
- which endpoint format each model uses.

candidates to try if available: GLM 5.3 Flash for chat and Claude Haiku 5.5 for filtering.

tests:

1. thirty scripted text chats per candidate model, scored for natural tone, correct tool calls and invented claims.
2. a labelled set of 100 real mentions to measure relevance filtering.
3. every claim in a brief opens a source that supports it.
4. a page change planted on a test page is caught on the next run.
5. a full conversation on a real iPhone.

## 13. build plan

| by | deliverable | done when |
|---|---|---|
| day 1 | accounts, key, Keiki to Worker loop | a text gets a model reply |
| day 2 | onboarding, reddit, news and web adapters, snapshots | a url produces a confirmed profile and a first brief |
| day 3 | feedback, scheduling test, demo | demo recorded on a real phone |

submission is due December 19, midnight PT: a demo, a GitHub repo, an X post that tags @MonidHQ and @onkeiki, and the form linked from Keiki's reply.

page change tracking needs an earlier snapshot, so the demo shows it on a test page. scheduled texts on the shared line are untested, and if they fail, the user asks for the brief.

## 14. not in v1

web dashboard, billing collection, X in the hackathon entry, AI visibility tracking, demographics, automatic posting.

## 15. open questions

1. what does the OpenCode key include?
2. does Keiki Starter run an external harness, and what does a turn cost?
3. can a scheduled message reach a user on the shared line?
4. will users pay 0.25 dollars for a brief?
5. is the name scoop free to use? domains and trademarks are unchecked.
