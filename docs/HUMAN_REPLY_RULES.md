# Human reply rules (decided 2 Dec 2026)

Why: the WhatsApp numbers are linked through an unofficial connection, so WhatsApp can restrict a number that behaves like a bot. Every customer reply must read and feel like a person at the shop wrote it. This is a standing rule for all future changes.

1. Reply only to people who message first. Never send unsolicited bulk messages from a customer number.
2. Wait before sending: a short typing pause of about 1.5 to 6 seconds that grows with the message length (made faster on 4 Dec 2026 at the owner's request), and at least 2.5 seconds between any two customer messages. Replies the team asks for by swipe reply go out at once (src/humanize.js, switch off only for tests with HUMAN_DELAY=false).
3. If a person starts chatting during the pause, send nothing.
4. Vary the wording. Common replies have several versions picked per chat (T.menu, askOrderNumber, notFound and so on). Never send the same text twice to one customer.
5. No numbered menus, no "reply with a number", no capital letters, no emoji spam, no marketing words. Short plain sentences, like a message typed on a phone.
6. No links in a first reply unless the customer asked for one (tracking links and bills are fine).
7. Keep the per chat reply limit, stop on STOP, and stay silent when unsure.
8. Say "our team" or "Nalanda Enterprises". Do not invent a person's name.
9. When wording changes, run `npm run templates` and keep the tests passing.

## Indian voice (added 4 Dec 2026)
- Customers are Indian shop owners and buyers. Write the way a shop owner here writes on WhatsApp: "sir", "please tell me", "okay sir, noted", "our team will call you". No British phrases or stiff formal English ("thank you for contacting us regarding", "I shall", "kindly be informed").
- A customer who writes in Hindi or Hinglish gets Hinglish back ("Theek hai sir, 100 earbuds. Per piece budget kitna rakha hai?"). Everyone else gets simple Indian English. Prices as ₹1,50,000 style, times as 11 AM to 7 PM.
- Never sound like a script: no "I have noted your requirement and will revert", no "as an AI". Short, warm, direct, one or two questions at a time.
- Swipe replies typed by the team are tidied only lightly and keep the team's own words.

- Always reply as the owner replying himself, on his behalf, in short natural Indian English or Hinglish. Never "assistant", "AI", "system", "we will provide you ..." style lines. (5 Dec 2026)
