const signoff = '\n\nBubbles\nHot Tub Factory Outlet\nLocally Owned & Operated';
const greeting = 'Hi {FirstName},\n\n';
const messages = [
[0,'Welcome','I got your hot tub request, {FirstName}!',`Bubbles here — the official hot tub expert (and unofficial troublemaker) at Hot Tub Factory Outlet.

I got your request, and one of my humans is taking a look at what you're searching for now.

In the meantime, if there's anything you forgot to tell us — a question, a particular hot tub you've been looking at, or even something you're completely confused about — just reply to this email. A real person at Hot Tub Factory Outlet will see it.

And don't worry, I haven't forgotten about your Duck Bucks. You've earned them. 😎

Talk soon,`],
[1,'What Matters Most','Quick question, {FirstName}...',`Bubbles here again.

There are a LOT of hot tubs out there, but here's a little secret: the best hot tub isn't necessarily the one with the most jets, the biggest pumps, or the fanciest brochure. It's the one that fits what YOU actually want to do with it.

So I've got one quick question:

What's the #1 reason you want a hot tub?

Relaxing after a long day?
Back or joint relief?
Spending more time with your family?
Entertaining friends?
Or maybe you just want your backyard to be the place everyone wants to hang out?

Just hit Reply and tell me. My humans read my mail. Apparently they don't trust me with the keyboard yet.`],
[2,'Jet Count','More jets = a better hot tub... right?',`Bubbles here with a little hot tub shopping advice.

Here's something that surprises a lot of people:

More jets doesn't necessarily mean a better hot tub.

A spa can have a huge jet count and still give you a lousy massage. What matters more is where the jets are positioned, what muscles they target, how they're powered, and whether the seats actually fit your body.

Think about it this way: 60 jets aimed at places that don't hurt aren't nearly as useful as 30 jets hitting exactly where you need them.

That's one reason we encourage people to actually sit in the spas when they visit our showroom. You'd be amazed how different two hot tubs can feel even when they look similar on paper.

And if therapy is important to you, tell us where you hurt — neck, shoulders, back, hips, legs, feet, or everywhere because apparently getting older is a team sport.

We'll help you find the seating and jet configuration that makes sense for you.`],
[3,'Your Backyard','Before you buy a hot tub... look at your backyard',`Bubbles again.

Today I'm going to save you from one of the easiest hot tub mistakes to avoid:

Picking the hot tub before thinking about where you're going to put it.

Before you fall in love with a particular spa, think about a few things:

How will it get into the backyard?
Where will the electrical connection come from?
Will it sit on a concrete pad, patio, deck, or something that still needs to be built?
And most importantly — will you actually want to walk out there and use it in February?

Around Pittsburgh, location matters. A beautiful hot tub 75 feet from the back door may seem like a great idea in July.

In January? Maybe not so much.

If you're unsure about your location, take a few pictures of your backyard with your phone. Bring them into the showroom or reply to this email and tell us what you're working with.

We've been doing this for more than 30 years. Chances are, we've seen a backyard like yours before.

Unless you're planning to put the hot tub through a standard doorway.
I've been asked about that.
More than once.`],
[4,'Buy Local','One question people forget to ask before buying a hot tub',`Bubbles here.

You've probably been comparing hot tubs, prices, jets, features and maybe even financing.

But there's another question that's pretty important:

Who are you actually buying it from?

A hot tub isn't something that gets dropped at your house and forgotten. You're probably going to own it for many years. At some point you'll have questions about water care, filters, maintenance, parts or service.

That's why buying from someone who'll still be here after the sale matters.

Hot Tub Factory Outlet is locally owned and operated right here in Western Pennsylvania.

We have two Pittsburgh-area showrooms, our own people, and more than 30 years of experience in the hot tub business.

We're not a giant company headquartered on the other side of the country pretending Pittsburgh is our hometown.
We're actually here.

And if something goes wrong someday, you won't need to send a duck across the country looking for somebody to help.

My legs are very short. That would take forever.`],
[6,'Operating Costs','What does a hot tub really cost to run?',`Bubbles here with a question I hear quite a bit: what will a hot tub do to my electric bill?

Insulation, your cover, water temperature, spa size, outdoor weather and how often you use it all matter. A price tag alone doesn't tell you what it'll cost to own.

Ask how the spa is insulated, how the cover seals, and what the manufacturer can tell you about its energy use. You'll get a better comparison than just counting pumps.

If you tell my humans which models you're considering, they'll help you compare them.

I prefer warm water myself. Apparently, feathers aren't an electrical specification.`],
[8,'Water Care','Is taking care of a hot tub a lot of work?',`Bubbles here.

A hot tub should be your place to unwind, not a second job.

Good water care starts with testing, keeping the filters clean and following the spa manufacturer's recommendations. Different systems have different routines.

Our team can show you what you'll need to do before you buy, and explain the maintenance process when we deliver your spa.

Want to know which water care system makes sense for you? Just reply.

I'm all for bubbles in the water. Mystery bubbles? Not so much.`],
[10,'Try Before Buying',"There's something you should do before choosing your hot tub",`Bubbles again.

Have you actually sat in the hot tubs you're considering?

A lounger that fits someone who's six feet tall might not feel right for someone who's five feet tall. Seat depth, footwell space and where the jets land matter.

Come see our showrooms in Monroeville or Wexford. We'll help you compare the different seating layouts and features without guessing from a brochure.

Reply with the showroom that's convenient for you, and my humans can help arrange your visit.

Don't worry, I won't make you bring a rubber duck.`],
[12,'Budget and Value',"Let's talk about your hot tub budget",`Bubbles here.

A hot tub is a big purchase, and you deserve a clear picture of what you're getting.

Ask about the total purchase and delivery costs, what's included, and your options for financing if you're interested. Comparing the entire package makes more sense than comparing a sale price by itself.

And if you have an older spa, ask us about trade-in options.

Don't forget to ask about any Duck Bucks offer that applies to the spa you choose.

Reply with the budget or model you're considering, and we'll help find a fit. No pressure. I promise not to quack at you about it.`],
[14,'Here to Help','Still thinking about a hot tub, {FirstName}?',`Bubbles here one more time.

Over the last couple of weeks, I've shared a few things to think about while you're shopping for a hot tub.

If you're still comparing options, have questions about getting one into your backyard, or just haven't found the right one yet, my humans are happy to help.

If you're ready to see spas in person, reply with Monroeville or Wexford and a day that works for you.

If now isn't the right time, that's okay too. We're here when you're ready.

Thanks for letting a duck help you shop. Hope to see you soon!`]
];
export const BUBBLES_STEPS = Object.freeze(messages.map(([day,title,subject,body],index)=>Object.freeze({step:index+1,day,title,subject,body:greeting+body+signoff})));
export function renderBubblesStep(step,firstName,{duckBucksEligible=true}={}){
 const name=String(firstName||'').replace(/[\r\n]/g,' ').trim().slice(0,100)||'there';
 const item=BUBBLES_STEPS.find(m=>m.step===step);
 if(!item)throw Error('Invalid Bubbles sequence step');
 let body=item.body.replaceAll('{FirstName}',()=>name);
 if(!duckBucksEligible&&step===1)body=body.replace("And don't worry, I haven't forgotten about your Duck Bucks. You've earned them. 😎\n\n",'');
 return {...item,subject:item.subject.replaceAll('{FirstName}',()=>name),body};
}
export function dueAt(startedAt,step){
 const item=BUBBLES_STEPS.find(m=>m.step===step);
 const start=new Date(startedAt);
 if(!item||!Number.isFinite(start.getTime()))throw Error('Invalid sequence timing');
 return new Date(start.getTime()+item.day*86400000);
}
