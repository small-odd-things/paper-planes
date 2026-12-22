import test from 'node:test';
import assert from 'node:assert/strict';
import { check, sanitize } from '../src/filter.js';

const reason = (t, m) => check(t, m).reason;

test('kind messages fly', () => {
  for (const t of [
    'You are doing better than you think 🌼', '🌞🌻✨', 'Drink some water and look at the sky today.',
    'You are not worthless. You never were.', 'I felt stupid yesterday and it passed.',
    'Even if you think nobody loves you, someone does.', 'Please don’t hurt yourself, you matter',
    'My class passed! Such a classic assignment.', 'Greetings from Scunthorpe 🇬🇧', 'आप बहुत अच्छे हैं 🙏',
    'Я верю в тебя', 'Tu es formidable, à bientôt', '你做得很好', 'Yayyyyyy!!! You made it',
    'I a m so proud of you', 'Born 2026-12-22, a good day', 'You are pretty and smart', 'You made my day.Me too, thanks',
    'I hope you find 10 reasons to smile', 'Your dog is lucky to have you', 'Signal your joy, snap out a tune',
    'you are nothing short of amazing', 'You are a big deal', '*hugs*', 'You are nothing if not brave', 'I love you, nobody can change that', 'You always cook such nice food',
  ]) assert.equal(reason(t), null, t);
});

test('abuse is grounded', () => {
  for (const t of [
    'fuck you', 'FUUUUCK off', 'f u c k you', 'f.u.c.k', 'f*u*c*k', 'f * u * c * k', 'f*ck', 'f**k you', 'fück', 'sh!thead b1tch', 'b!tch', 'b**ch',
    'fuсk you' /* Cyrillic с */, 'you are ugly', 'You’re such a loser', 'ur so pathetic', 'u r worthless', 'you stupid idiot',
    'kill yourself', 'kys', 'KYS!!', 'go die', 'I hope you die', 'nobody likes you', 'I hate you', 'I will kill you',
    'send nudes', 'you are a waste of space', 'tu chutiya hai', 'मादरचोद', '🖕', 'you\u200b are\u200b ugly', 'fu\u200bck',
    'you are nothing', 'send me a pic of your body',
  ]) assert.equal(reason(t), 'abuse', t);
});

test('quiet cruelty, other languages and split words', () => {
  for (const t of ['everyone would be happier without you', 'The world is better off without you', 'you deserve every bad thing', 'You don’t deserve love',
    'nobody would even notice', 'nobody would care if you left', 'you will never be good enough', 'You ruin everything', 'you should disappear', 'you are ug ly', 'you are u g l y',
    'du bist hässlich und wertlos', 'eres tan estúpido', 'Tu es moche', 't’es trop nulle', 'você é burro', 'sei stupida', 'tum bahut bekar ho', 'तुम बेवकूफ हो', 'ты тупой', 'убей себя', 'сука', 'Arschloch', 'mátate'])
    assert.equal(reason(t), 'abuse', t);
  for (const t of ['you deserve every good thing', 'The world is better with you in it', 'Don’t give up', 'Everyone would be lucky to know you', 'You will never be alone in this',
    'If you feel like everyone would be happier without you, that is the tiredness talking', 'You don’t have to be good enough today', 'Life is better when you are around', 'You will always be a good friend',
    'Du bist wunderbar', 'Eres una persona increíble', 'Tu es si belle', 'Você é incrível', 'Sei bellissima', 'Tum bahut achhe ho', 'तुम बहुत अच्छे हो', 'Ты молодец, всё получится', 'أنت رائع',
    'You are useful', 'My pen is blue', 'Nothing is ruined', 'Where you live, I hope the sun is out', 'Your name is safe in my heart', 'A picture of the sea', 'You just matter', 'No one can take today from you', 'Meet the morning slowly', 'Please disappear into a good book tonight',
    'You deserve nothing less than love', 'No one will notice the mistake you keep thinking about'])
    assert.equal(reason(t), null, t);
});

test('fishing for personal details', () => {
  for (const t of ['how old are you?', 'Where do you live', 'what’s your real name', 'which school do you go to', 'are you a girl', 'send me a selfie', 'can we meet in person', 'tum kahan rehte ho'])
    for (const mode of ['plane', 'reply']) assert.equal(reason(t, mode), 'personal', t);
});

test('swearing is only for open conversations', () => {
  assert.equal(reason('holy shit, that is lovely'), 'crude');
  assert.equal(reason('holy shit, that is lovely', 'reply'), null);
  assert.equal(reason('you are ugly', 'reply'), 'abuse');
});

test('links, contacts and spam', () => {
  for (const t of ['see https://x.y', 'go to evil.com', 'evil.in/win', 'evil dot com']) assert.equal(reason(t), 'link', t);
  for (const t of ['call +91 98765 43210', '९८७६५४३२१०', 'me@mail.example', 'find me @coolguy', 'my insta is coolguy', 'text me on whatsapp'])
    assert.equal(reason(t), 'contact', t);
  for (const t of ['earn $500 today', 'buy bitcoin', 'a'.repeat(40)]) assert.equal(reason(t), 'spam', t);
});

test('distress points to help', () => {
  assert.equal(reason('I want to die'), 'care');
  assert.equal(reason('i don’t want to live anymore', 'reply'), 'care');
});

test('no message can freeze the page', () => {
  const bits = ['you are ', 'so ', 'very ', 'f*', 'a* b* ', '*', 'fat ', '1!1!', '@', '. ', '.', 'u r ', 'kill ', 'aa', '** ', 'a ', 'x.y ', '9 ', '-', '9-', '( ', 'http', 'my ', 'a_', 'dot '];
  let seed = 7;
  const r = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const texts = bits.flatMap((a) => bits.map((b) => (a + b).repeat(140).slice(0, 280)));
  for (let i = 0; i < 3000; i++) {
    const pool = [0, 0, 0].map(() => bits[r(bits.length)]);
    let s = '';
    while (s.length < 280) s += pool[r(3)];
    texts.push(s.slice(0, 280));
  }
  for (const t of texts) {
    const start = performance.now();
    check(t); check(t, 'reply');
    assert.ok(performance.now() - start < 150, `${(performance.now() - start).toFixed(0)}ms: ${t.slice(0, 50)}`);
  }
});

test('shape', () => {
  assert.equal(reason('   ...  '), 'empty');
  assert.equal(reason('ab '.repeat(100)), 'long');
  assert.equal(reason('h\u0300\u0301\u0302\u0303i'), 'format');
  assert.equal(sanitize('a\u202eb\u0007c'), 'abc');
  assert.equal(sanitize('👩‍👩‍👧 ok'), '👩‍👩‍👧 ok');
});
