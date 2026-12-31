/**
 * Everyone's account: the person they are on the trip, and a password. What's
 * kept is a slow, salted hash, apart from the trip so it's never sent anywhere.
 *
 * Sign-ins and agent keys aren't stored. They're worked out from a secret in
 * the database and a stamp on the account, so changing a password ends them all.
 */
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SCHEMAS, type Item } from '../lib/schema.ts';
import { readAll, Refused, sameName, save } from './items.ts';
import type { Store } from './store.ts';

interface Account {
  salt: string;
  hash: string;
  stamp: string;
}

export const MIN_PASSWORD = 6;
const slow = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;

export const same = (a: string, b: string): boolean => {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
};

/** Phones like to add a space, and é can be typed two ways. */
const tidy = (password: string) => password.normalize('NFKC').trim();

async function lockUp(password: string): Promise<Account> {
  const p = tidy(password);
  if ([...p].length < MIN_PASSWORD) throw new Refused(400, `Use at least ${MIN_PASSWORD} characters for the password.`);
  if (p.length > 200) throw new Refused(400, "That password is too long.");
  const salt = randomBytes(16).toString('base64url');
  return { salt, hash: (await slow(p, salt, 32)).toString('base64url'), stamp: randomBytes(9).toString('base64url') };
}
const opens = async (a: Account, password: string): Promise<boolean> =>
  password.length <= 400 && same((await slow(tidy(password), a.salt, 32)).toString('base64url'), a.hash);

// The secret never changes, so one read lasts as long as the server does.
const secrets = new WeakMap<Store, Promise<string>>();
async function sign(store: Store, ...parts: string[]): Promise<string> {
  let secret = secrets.get(store);
  if (!secret) {
    secret = store.secret(randomBytes(32).toString('base64url'));
    secrets.set(store, secret);
    secret.catch(() => secrets.delete(store));
  }
  return createHmac('sha256', await secret).update(JSON.stringify(parts)).digest('base64url');
}

/** `session` is what a browser keeps, `agent` what somebody gives their agent. */
export type Pass = 'session' | 'agent';
async function passFor(store: Store, kind: Pass, person: string, a: Account): Promise<string> {
  return `${person}.${await sign(store, kind, person, a.stamp)}`;
}

/** The person a pass belongs to, if it's still good and they're on the trip. */
export async function whoIs(store: Store, kind: Pass, pass: string): Promise<string | null> {
  const [person, ...rest] = pass.split('.');
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(person) || rest.length !== 1) return null;
  const found = await store.account(person);
  if (!found.account || !found.person || JSON.parse(found.person).deletedAt) return null;
  return same(pass, await passFor(store, kind, person, JSON.parse(found.account))) ? person : null;
}

export async function agentKey(store: Store, person: string): Promise<string> {
  const { account } = await store.account(person);
  if (!account) throw new Refused(404, 'No account.');
  return passFor(store, 'agent', person, JSON.parse(account));
}

export const feedToken = (store: Store): Promise<string> => sign(store, 'calendar');

const named = async (store: Store, name: string): Promise<{ people: Item<'person'>[]; match?: Item<'person'> }> => {
  const people = (await readAll(store)).filter((i): i is Item<'person'> => i.kind === 'person' && !i.deletedAt);
  return { people, match: people.find((p) => sameName(p.name) === sameName(name)) };
};

export interface SignedIn {
  person: string;
  session: string;
}

/**
 * A new account. If a friend already added that name and nobody has set a
 * password for it, this takes it over, with the days and votes it has.
 */
export async function createAccount(store: Store, nameIn: string, password: string): Promise<SignedIn> {
  const checked = SCHEMAS.person.shape.name.safeParse(nameIn);
  if (!checked.success) throw new Refused(400, 'Enter your name, up to 40 characters.');
  const name = checked.data;
  const account = await lockUp(password);
  const taken = () => new Refused(409, `${name} already has an account. Sign in instead, or add an initial if that's somebody else.`);
  const { people, match } = await named(store, name);
  if (match && (await store.account(match.id)).account) throw taken();
  let id = match?.id;
  if (!id) {
    const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
    id = `${slug || 'p'}-${randomBytes(3).toString('hex')}`;
    const free = Array.from({ length: 9 }, (_, i) => i).find((i) => !people.some((p) => p.line === i));
    await save(store, 'person', id, { name, line: free ?? people.length % 9 }, id);
  }
  if (!(await store.setAccount(id, JSON.stringify(account), { onlyNew: true }))) throw taken();
  return { person: id, session: await passFor(store, 'session', id, account) };
}

export async function signIn(store: Store, name: string, password: string): Promise<SignedIn> {
  const { match } = await named(store, name);
  const raw = match && (await store.account(match.id)).account;
  if (!match || !raw) throw new Refused(404, `There's no account for ${name.trim().slice(0, 40) || 'that name'} yet. Create one.`);
  const account = JSON.parse(raw) as Account;
  if (!(await opens(account, password))) throw new Refused(401, "That's not the right password.");
  return { person: match.id, session: await passFor(store, 'session', match.id, account) };
}

export async function changePassword(store: Store, person: string, current: string, next: string): Promise<SignedIn> {
  const { account } = await store.account(person);
  if (!account || !(await opens(JSON.parse(account), current))) throw new Refused(403, "That's not your current password.");
  const fresh = await lockUp(next);
  await store.setAccount(person, JSON.stringify(fresh));
  return { person, session: await passFor(store, 'session', person, fresh) };
}

/** For a friend who forgot theirs. It shows in the activity list who did it. */
export async function resetPassword(store: Store, person: string, by: string): Promise<string> {
  const found = await store.account(person);
  if (!found.person || JSON.parse(found.person).deletedAt) throw new Refused(404, "They're not on the trip.");
  if (!found.account) throw new Refused(400, "They haven't made an account yet, so there's nothing to reset.");
  // Nothing that's easy to mix up when read out loud.
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const temporary = Array.from(randomBytes(10), (b) => letters[b % letters.length]).join('');
  await store.setAccount(person, JSON.stringify(await lockUp(temporary)), {
    entry: { at: new Date().toISOString(), by, action: 'changed', kind: 'person', id: person, label: JSON.parse(found.person).name, detail: 'password reset' },
  });
  return temporary;
}
