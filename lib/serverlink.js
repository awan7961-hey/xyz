'use strict';

// lib/serverlink.js — SAARE SERVERS KI LIST (EK HI JAGAH)
//
//   Ye file AWAN MD ke SAARE servers ki list hai. Isay ye use karte hain:
//     lib/control.js       (SERVERS — .report / .chreport / .chpoll / .chreact,
//                           follow / unfollow / react / poll)
//     plugins/bot-status.js (ALL_SERVERS + PAIR_ONLY_SERVERS — .server /
//                           .botstatus / .status, .pair)
//
//   Server add/change karna ho to SIRF YAHAN karo — kisi aur file me server
//   list nahi hai. File save karo, saare servers par deploy + restart karo.
//
//   Har entry:
//     id    — server ka PAKKA naam (Heroku Config Vars me SERVER_ID bhi yahi
//             hona chahiye, warna local-server match nahi hoga)
//     name  — control commands me dikhne wala naam (jaise 'Server 01')
//     label — .server / .status me dikhne wala naam (jaise 'Server 1')
//     url   — server ka Heroku URL, aakhir me / ke saath
//     limit — is server par max users (status me load dikhane ke liye)
//
//   NAYA SERVER KAISE ADD KARO:
//     1. Neeche wali list me aik line copy karo.
//     2. id badlo (jaise 'srv6'), name/label badlo, url badlo.
//     3. File save karo, saare servers par deploy + restart karo.
//   Server hatana ho to uski line delete kar do. Koi aur change nahi chahiye.
//
//   Pairing (.pair command) SIRF PAIR_ONLY_SERVERS par jata hai (neeche).
//   Abhi srv3 + srv4 hain (jaise pehle tha). srv5 par bhi pairing chahiye
//   to uski line PAIR_ONLY_SERVERS me add kar do.

const DEFAULT_SERVER_LIMIT = 50;

const SERVERS = [
  { id: 'srv1', name: 'Server 01', label: 'Server 1', url: 'https://awan-9f130c0006ac.herokuapp.com/', limit: 50 },
  { id: 'srv2', name: 'Server 02', label: 'Server 2', url: 'https://awan3-1b8ca8c98b9e.herokuapp.com/', limit: 50 },
  { id: 'srv3', name: 'Server 03', label: 'Server 3', url: 'https://awan4-15c53bb07640.herokuapp.com/', limit: 50 },
  { id: 'srv4', name: 'Server 04', label: 'Server 4', url: 'https://awqn5-666db32d64db.herokuapp.com/', limit: 50 },
  { id: 'srv5', name: 'Server 05', label: 'Server 5', url: 'https://awan-dev-32e657ff871f.herokuapp.com/', limit: 50 },
];
// Naya dev server (Zahid alag se banayega) — jab ban jaye to yahan add karo:
//   { id: 'srv-dev', name: 'Mera Server (Dev)', label: 'Dev', url: 'https://NAYA-DEV.herokuapp.com/', limit: 50 },

// Pairing requests go ONLY to these servers (pehle jaisa — srv3 + srv4).
const PAIR_ONLY_SERVERS = SERVERS.filter((s) => s.id === 'srv3' || s.id === 'srv4');

module.exports = { SERVERS, PAIR_ONLY_SERVERS, DEFAULT_SERVER_LIMIT };
