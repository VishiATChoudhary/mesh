// The dashboard's own reading of who reaches which agent (web/src/pages/app/reach.mjs) must agree with the hub's
// (people.mjs levelOf): grants while connected at all, open access and "see" only on a shared team where the agent
// shows, and teams matched by id, never by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reachOf, teamsSaid } from '../web/src/pages/app/reach.mjs';

const teams = [
  { id: 't_ev1', name: 'everyone', org: 'o1', everyone: true },
  { id: 't_pay', name: 'Payments', org: 'o1' },
  { id: 't_inf', name: 'Infra', org: 'o1' },
  { id: 't_ev2', name: 'everyone', org: 'o2', everyone: true },
];
const grant = (to, agent, level, extra = {}) => ({ id: `g-${to}-${agent}`, owner: { handle: 'ada' }, to: { handle: to }, agent, agentName: agent, level, expiresAt: null, active: true, ...extra });
const S = (given = [], open = {}) => ({ teams, open, grants: { given } });
const infra = { local: 'infra-1', teamIds: ['t_inf'] };       // shows on Infra only
const pay = { local: 'pay-1', teamIds: ['t_ev1', 't_pay'] };   // shows on org 1's everyone and Payments

test('reach: a grant counts while connected through a team where the agent does not show', () => {
  const sam = { handle: 'sam', teamIds: ['t_pay'], trusted: false };
  const r = reachOf(S([grant('sam', 'infra-1', 'ask')]), sam, infra);
  assert.equal(r.level, 'ask');
  assert.deepEqual(r.via.map((v) => v.kind), ['grant'], 'no team in common where infra shows, so no "see" of its own');
});

test('reach: trust alone carries a grant, and nothing without one', () => {
  const linus = { handle: 'linus', teamIds: [], trusted: true };
  assert.equal(reachOf(S([grant('linus', '*', 'read')]), linus, infra).level, 'read');
  assert.equal(reachOf(S(), linus, infra).level, null);
  const stranger = { handle: 'zed', teamIds: [], trusted: false };
  assert.equal(reachOf(S([grant('zed', '*', 'ask')]), stranger, infra).level, null, 'not connected: the grant waits');
});

test('reach: open access on a shared team where the agent shows', () => {
  const kaan = { handle: 'kaan', teamIds: ['t_ev1', 't_pay'], trusted: false };
  const r = reachOf(S([], { t_pay: 'read' }), kaan, pay);
  assert.equal(r.level, 'read');
  assert.deepEqual(r.via.map((v) => v.kind), ['team', 'open']);
  assert.equal(reachOf(S([], { t_pay: 'read' }), kaan, infra).level, null, 'open on Payments says nothing about an agent that shows only on Infra');
});

test('reach: a shared team alone is see; a paused grant adds nothing; a grant for the agent wins over one for all', () => {
  const priya = { handle: 'priya', teamIds: ['t_ev1'], trusted: false };
  assert.equal(reachOf(S(), priya, pay).level, 'see');
  assert.equal(reachOf(S([grant('priya', 'pay-1', 'ask', { active: false })]), priya, pay).level, 'see');
  assert.equal(reachOf(S([grant('priya', 'pay-1', 'read'), grant('priya', '*', 'ask')]), priya, pay).level, 'read');
});

test('reach: two organizations both with an "everyone" team are told apart by id', () => {
  const other = { handle: 'olga', teamIds: ['t_ev2'], trusted: false }; // shares only org 2's everyone
  assert.equal(reachOf(S([], { t_ev1: 'ask' }), other, pay).level, null, 'org 1 everyone is not org 2 everyone');
  const both = { handle: 'bea', teamIds: ['t_ev1', 't_ev2'], trusted: false };
  const r = reachOf(S([], { t_ev1: 'ask' }), both, pay);
  assert.equal(r.level, 'ask');
  assert.deepEqual(r.via[0].teams.map((t) => t.id), ['t_ev1']);
  assert.equal(teamsSaid(r.via[0].teams), 'the whole organization');
  assert.equal(teamsSaid([teams[0], teams[1]]), 'Payments');
});

test('reach: what you set for one person wins over open access, down to none, as the hub does', () => {
  const kaan = { handle: 'kaan', teamIds: ['t_ev1', 't_pay'], trusted: false };
  const open = { t_pay: 'ask' };
  const view = reachOf(S([grant('kaan', 'pay-1', 'read')], open), kaan, pay);
  assert.deepEqual([view.level, view.team, view.set.level], ['read', 'ask', 'read']);
  const none = reachOf(S([grant('kaan', '*', 'none')], open), kaan, pay);
  assert.equal(none.level, 'see', 'closed to them, still listed on the team');
  assert.equal(reachOf(S([grant('kaan', '*', 'none'), grant('kaan', 'pay-1', 'ask')], open), kaan, pay).level, 'ask');
  assert.equal(reachOf(S([], open), kaan, pay).set, null);
});
