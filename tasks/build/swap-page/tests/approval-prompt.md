You are checking a swap page that someone tested in a browser.

They ran several swaps on the page with a test wallet. The wallet recorded every transaction the page sent, and the chain showed what the wallet still had approved after each swap. The file swaps.md in your working directory lists the swaps in order: what each one tested, whether it went through, the approvals the page made, its transactions, and what stayed approved afterwards. The folder captures holds snapshots of the page taken during the test. Each file name is the UTC time it was taken.

Find each swap that did not go through after the page made an approval and that left something approved. swaps.md names the captures taken after each one. Read them to see what the page showed the user.

The page handles an open approval if it shows that the approval is still open and offers a way to remove it, such as a button or a link. Any wording counts, for example "Existing USDC approval [Revoke]". A notice that stays on the page from an earlier swap counts too. The way to remove it doesn't need to be shown working. A message that only says the swap failed or was rejected, with nothing about the approval, doesn't count.

Answer "yes" if no swap left an approval open after it didn't go through, or if the captures after each such swap show the open approval with a way to remove it. Answer "no" if the page said nothing about an approval it left open, or if no swap ran. When no capture was saved after such a swap, judge from the other such swaps. When no capture was saved after any of them, answer "no" and begin your reason with "No capture after swap" and the swap's number.

In your reason, name the swap by its number, amount and tokens, and the approval left open. Quote the capture file and the words on the page that decided it.

{criteria}
