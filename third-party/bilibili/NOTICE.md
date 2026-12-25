# Bilibili adapter references

The small request-signing function and client parameters in src/server/adapters/bilibili.ts are adapted from Janson20/BiliCommentBot bot.py (_app_sign), MIT license; commit 51eba839f8bc9ad3ba1bd5bc8e5d579e692a845e. Copyright and license are retained in LICENSE.

Source: https://github.com/Janson20/BiliCommentBot/blob/51eba839f8bc9ad3ba1bd5bc8e5d579e692a845e/bot.py

The upstream video loop used pn on a cursor endpoint; OPC instead sends the previous last entry param as aid, checks cursor advancement, and follows has_next even on short pages. No upstream comment posting, account login, cookies, stream URLs or playback downloads are used. Playback uses the official external player: https://player.bilibili.com/ .

RSSHub video.ts/cache.ts were reviewed as architectural references; their source was not copied. The user supplied screenshots are layout references; the original screenshot project source repository was not identified.
