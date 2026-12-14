// Gmail -> DSA CRM relay for "Banking partner emails" (F-05). A Google Apps Script that runs inside a Gmail account used only for this.
// Every 5 minutes it posts new mail to the CRM's signed inbound address (POST /public/v1/lender-email/inbound/{pathId}); the CRM reads it,
// keeps only a masked extract and puts it in the review list. Setup: README.md in this folder.
//
// Script properties (Project Settings > Script properties). Never write these in the code.
//   INBOUND_URL     the full inbound address from the CRM (https://...)
//   SIGNING_SECRET  the signing secret, shown once when the address is created
//   SENDER_DOMAINS  optional, comma separated: only mail from these domains is sent to the CRM, the rest stays in Gmail
//
// Nothing about an email is ever logged: only counts and HTTP status codes.

var SEARCH_QUERY = 'in:inbox newer_than:2d';
var PAGE_SIZE = 50;
var MAX_PAGES = 4;
var MAX_PER_RUN = 50;
var REMEMBERED_IDS = 400; // about 7.6 KB: a script property holds 9 KB
var MAX_TEXT = 20000;
var AUTH_RESULTS = ['pass', 'fail', 'softfail', 'neutral', 'none', 'temperror', 'permerror', 'policy'];
var GMAIL_AUTH_SERVER = 'mx.google.com';

/** Run once after setting the properties: starts the 5-minute timer. Mail older than this moment is not sent. */
function installTrigger() {
  readSettings_();
  startAfter_();
  ScriptApp.getProjectTriggers()
    .filter(function (t) {
      return t.getHandlerFunction() === 'relayNewEmails';
    })
    .forEach(function (t) {
      ScriptApp.deleteTrigger(t);
    });
  ScriptApp.newTrigger('relayNewEmails').timeBased().everyMinutes(5).create();
}

/** Sends each new message once. A message the CRM did not take is tried again on the next run (the CRM ignores repeats). */
function relayNewEmails() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    relay_(readSettings_());
  } finally {
    lock.releaseLock();
  }
}

function relay_(settings) {
  var props = PropertiesService.getScriptProperties();
  var sentIds = JSON.parse(props.getProperty('SENT_IDS') || '[]');
  var known = {};
  sentIds.forEach(function (id) {
    known[id] = true;
  });
  var messages = newMessages_(settings, known, startAfter_());
  var count = { sent: 0, refused: 0, failed: 0 };

  for (var i = 0; i < messages.length && i < MAX_PER_RUN; i++) {
    var status = post_(settings, payloadOf_(messages[i]));
    if (status === 200) count.sent++;
    else if (status === 400 || status === 422) count.refused++;
    else {
      count.failed++;
      console.log('relay: the CRM answered ' + status);
      // A wrong secret or address fails for every message: stop and try again later.
      if (status === 401) break;
      continue;
    }
    sentIds.push(messages[i].getId());
    props.setProperty('SENT_IDS', JSON.stringify(sentIds.slice(-REMEMBERED_IDS)));
  }
  console.log('relay: sent ' + count.sent + ', refused ' + count.refused + ', failed ' + count.failed);
}

function newMessages_(settings, known, startAfter) {
  var found = [];
  for (var page = 0; page < MAX_PAGES; page++) {
    var threads = GmailApp.search(SEARCH_QUERY, page * PAGE_SIZE, PAGE_SIZE);
    threads.forEach(function (thread) {
      thread.getMessages().forEach(function (message) {
        if (known[message.getId()] || message.isDraft() || message.isInTrash()) return;
        if (message.getDate().getTime() < startAfter) return;
        if (!fromAllowedDomain_(settings.senderDomains, message.getFrom())) return;
        found.push(message);
      });
    });
    if (threads.length < PAGE_SIZE) break;
  }
  return found.sort(function (a, b) {
    return a.getDate().getTime() - b.getDate().getTime();
  });
}

function readSettings_() {
  var props = PropertiesService.getScriptProperties();
  var url = (props.getProperty('INBOUND_URL') || '').trim();
  var secret = (props.getProperty('SIGNING_SECRET') || '').trim();
  if (!url || !secret)
    throw new Error('Set INBOUND_URL and SIGNING_SECRET in Project Settings > Script properties.');
  if (url.indexOf('https://') !== 0) throw new Error('INBOUND_URL must start with https://');
  var senderDomains = (props.getProperty('SENDER_DOMAINS') || '')
    .toLowerCase()
    .split(',')
    .map(function (d) {
      return d.trim();
    })
    .filter(Boolean);
  return { url: url, secret: secret, senderDomains: senderDomains };
}

/** The moment the relay was first set up. */
function startAfter_() {
  var props = PropertiesService.getScriptProperties();
  var value = Number(props.getProperty('START_AFTER'));
  if (value) return value;
  var now = Date.now();
  props.setProperty('START_AFTER', String(now));
  return now;
}

function fromAllowedDomain_(domains, from) {
  if (!domains.length) return true;
  var m = /@([A-Za-z0-9.-]+)>?\s*$/.exec(String(from).trim());
  if (!m) return false;
  var domain = m[1].toLowerCase();
  return domains.some(function (d) {
    return domain === d || domain.slice(-(d.length + 1)) === '.' + d;
  });
}

function payloadOf_(message) {
  var from = String(message.getFrom());
  var address = /<[^<>]*>\s*$/.exec(from);
  if (from.length > 320 && address) from = address[0];
  var payload = {
    messageId: String(message.getHeader('Message-ID') || 'gmail:' + message.getId())
      .trim()
      .slice(0, 200),
    from: from.slice(-320),
    subject: String(message.getSubject() || '').slice(0, 1000),
    text: String(message.getPlainBody() || '').slice(0, MAX_TEXT),
  };
  var authentication = authenticationOf_(message.getRawContent());
  if (authentication) payload.authentication = authentication;
  return payload;
}

/**
 * What Gmail found when it received the message. Only the FIRST Authentication-Results header is read, and only when Gmail wrote it: Gmail
 * adds its own at the top, while a sender can put any header further down. Quoted text and comments are removed first, because they carry
 * parts of the sender's own address. Anything unclear means nothing is reported, so the CRM treats the sender as not verified.
 */
function authenticationOf_(raw) {
  var head = String(raw).split(/\r?\n\r?\n/)[0];
  var lines = head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/);
  var header = lines.filter(function (line) {
    return /^authentication-results:/i.test(line);
  })[0];
  if (!header) return null;
  var value = header.slice(header.indexOf(':') + 1).replace(/"(\\.|[^"\\])*"/g, ' ');
  while (/\([^()]*\)/.test(value)) value = value.replace(/\([^()]*\)/g, ' ');
  var parts = value.split(';');
  if (parts[0].trim().split(/\s+/)[0].toLowerCase() !== GMAIL_AUTH_SERVER) return null;

  var found = { dkim: [] };
  parts.slice(1).forEach(function (part) {
    var m = /^\s*(dkim|spf|dmarc)\s*=\s*([A-Za-z]+)/i.exec(part);
    if (!m) return;
    var method = m[1].toLowerCase();
    var result = m[2].toLowerCase();
    if (AUTH_RESULTS.indexOf(result) < 0) return;
    if (method !== 'dkim') {
      found[method] = result;
      return;
    }
    var domain =
      /\sheader\.d=([A-Za-z0-9.-]+)/i.exec(part) || /\sheader\.i=[^\s;]*@([A-Za-z0-9.-]+)/i.exec(part);
    if (domain && found.dkim.length < 20)
      found.dkim.push({ domain: domain[1].toLowerCase(), result: result });
  });
  return found;
}

/** Signs and posts one message: X-Email-Signature = v1=HMAC-SHA256(secret, timestamp + '.' + body). Returns the HTTP status, 0 if unreachable. */
function post_(settings, payload) {
  // Plain ASCII, so the bytes signed here are exactly the bytes the CRM receives.
  var body = JSON.stringify(payload).replace(/[\u007f-\uffff]/g, function (c) {
    return '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4);
  });
  var timestamp = String(Math.floor(Date.now() / 1000));
  var signature = Utilities.computeHmacSha256Signature(timestamp + '.' + body, settings.secret)
    .map(function (b) {
      return ('0' + (b & 0xff).toString(16)).slice(-2);
    })
    .join('');
  try {
    return UrlFetchApp.fetch(settings.url, {
      method: 'post',
      contentType: 'application/json',
      payload: body,
      headers: { 'X-Email-Timestamp': timestamp, 'X-Email-Signature': 'v1=' + signature },
      muteHttpExceptions: true,
      followRedirects: false,
    }).getResponseCode();
  } catch (e) {
    return 0;
  }
}
