import assert from 'node:assert/strict';
import { validateH3HandContacts, type H3ContactShot, type H3HandContacts, type H3ContactAction } from '../src/h3HandContinuity';

const contacts = (leftHand: readonly string[] | null, rightHand: readonly string[] | null): H3HandContacts => ({ leftHand, rightHand });
const shot = (shotIndex: number, handContacts: H3HandContacts, actions: H3ContactAction[] = []): H3ContactShot => ({
  shotIndex, handStates: [{ actor: 'hero', handContacts }], actions,
});
const action = (eventId: string, startSec: number, endSec: number, handContacts: H3HandContacts, requiresFreeHands?: H3ContactAction['requiresFreeHands']): H3ContactAction => ({
  actor: 'hero', eventId, startSec, endSec, handsAfter: { handContacts }, requiresFreeHands,
});
const initial = contacts(['phone-1'], ['pole-1']);
const freeLeft = contacts([], ['pole-1']);
const coin = contacts(['coin-1'], ['pole-1']);
const release = action('release', 0, 1, freeLeft);
const pick = action('pick', 1, 2, coin, ['leftHand']);
const cases: [string, H3ContactShot[], RegExp | null][] = [
  ['same contacts across cuts', [shot(1, initial), shot(2, initial)], null],
  ['unexplained hand swap', [shot(1, initial), shot(2, contacts([], ['phone-1']))], /H3_HAND_CONTACT_DISCONTINUITY/],
  ['explicit release and pickup', [shot(1, initial, [release, pick]), shot(2, coin)], null],
  ['occupied left hand', [shot(1, initial, [pick])], /H3_HAND_OCCUPIED/],
  ['unknown does not mean free', [shot(1, contacts(null, ['pole-1']), [pick])], /H3_HAND_FREE_UNKNOWN/],
  ['out-of-order events are evaluated by time', [shot(1, initial, [pick, release])], null],
  ['overlapping hand operations', [shot(1, initial, [action('release', 0, 2, freeLeft), pick])], /H3_HAND_ACTION_OVERLAP/],
  ['unknown during camera cut', [shot(1, initial), shot(2, contacts(null, ['pole-1']))], null],
  ['same object held by both hands', [shot(1, contacts(['box'], ['box']))], null],
  ['known time jump', [shot(1, initial), {...shot(2, freeLeft), handContinuityBreak: '次日'}], null],
  ['anonymous background', [{shotIndex: 1, handStates: [], actions: []}], null],
  ['unknown actor', [{shotIndex: 1, handStates: [], actions: [pick]}], /H3_HAND_ACTOR_UNKNOWN/],
  ['malformed contacts', [shot(1, contacts(['phone-1', 'phone-1'], []))], /缺少有效handContacts/],
];
for (const [name, input, expected] of cases) {
  const before = JSON.stringify(input);
  const issues = validateH3HandContacts(input);
  if (expected) assert.match(issues.join('\n'), expected, name);
  else assert.deepEqual(issues, [], name);
  assert.equal(JSON.stringify(input), before, name + ' must not mutate input');
}
console.log('h3HandContinuity: ' + cases.length + ' groups passed');
