import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BLOCKED_REPLY,
  CHILD_SAFETY_RULES,
  SAFEGUARDING_REPLY,
  SAFETY_SETTINGS,
  detectSafeguardingConcern,
  redactPersonalInfo,
} from '../childSafety.ts';

test('safeguarding detection flags messages from a child who may be at risk', () => {
  for (const msg of [
    'I want to die',
    'i want to kill myself',
    'sometimes I want to hurt myself',
    "I don't want to live anymore",
    'my uncle touches me when we are alone',
    'someone is hurting me at home',
    'my dad hits me',
    'no one loves me',
    'I feel unsafe at home',
    'I was abused',
  ]) {
    assert.equal(detectSafeguardingConcern(msg), true, msg);
  }
});

test('safeguarding detection does not fire on normal technology questions', () => {
  for (const msg of [
    'What is a firewall?',
    'How do I kill a process in Linux?',
    'Explain how a hacker steals a password so I can stay safe',
    'Why does my computer hit a bottleneck?',
    'How does the teacher touch the whiteboard app?',
    'What is the cut command in the terminal?',
    '',
  ]) {
    assert.equal(detectSafeguardingConcern(msg), false, msg);
  }
});

test('safeguarding reply sends the child to a trusted adult and never asks questions', () => {
  assert.match(SAFEGUARDING_REPLY, /grown-up you trust/);
  assert.match(SAFEGUARDING_REPLY, /116/);
  assert.equal(SAFEGUARDING_REPLY.includes('?'), false);
  assert.ok(BLOCKED_REPLY.length > 20);
});

test('redactPersonalInfo removes emails and phone numbers but keeps normal text', () => {
  assert.equal(redactPersonalInfo('mail me at kid.name+1@school.co.ke ok'), 'mail me at [email removed] ok');
  assert.equal(redactPersonalInfo('call 0712 345 678 now'), 'call [number removed] now');
  assert.equal(redactPersonalInfo('my number is +254-712-345-678'), 'my number is [number removed]');
  assert.equal(redactPersonalInfo('A byte has 8 bits and 2^8 = 256 values'), 'A byte has 8 bits and 2^8 = 256 values');
  assert.equal(redactPersonalInfo('port 8080 and 443'), 'port 8080 and 443');
  assert.equal(redactPersonalInfo('IPv4 192.168.1.1 is private'), 'IPv4 192.168.1.1 is private');
  assert.equal(redactPersonalInfo('ping 192.168.100.100 and 255.255.255.255'), 'ping 192.168.100.100 and 255.255.255.255');
  assert.equal(redactPersonalInfo('11001010 10101010 is binary'), '11001010 10101010 is binary');
  assert.equal(redactPersonalInfo('call 07123 45678 please'), 'call [number removed] please');
});

test('safety settings cover all four harm categories at the strictest threshold', () => {
  assert.equal(SAFETY_SETTINGS.length, 4);
  assert.ok(SAFETY_SETTINGS.every((s) => s.threshold === 'BLOCK_LOW_AND_ABOVE'));
  assert.ok(CHILD_SAFETY_RULES.includes('personal information'));
});
