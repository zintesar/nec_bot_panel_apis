// test-client/send-test-push.js
require('dotenv').config();
const webpush = require('web-push');
const fs = require('fs');
const path = require('path');

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT,
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

// If passed as CLI argument or file
let sub;
const subArg = process.argv[2];

if (subArg) {
  try {
    sub = JSON.parse(subArg);
  } catch {
    console.error('Invalid JSON passed as argument.');
    process.exit(1);
  }
} else {
  console.log('Usage: node test-client/send-test-push.js \'<SUBSCRIPTION_JSON>\'');
  process.exit(1);
}

const payload = JSON.stringify({
  title: '🚨 Test Notification from NEC Bot',
  body: 'Human support requested for customer +16315551234',
  data: { url: '/chat/123' },
});

console.log('Sending push notification to:', sub.endpoint.substring(0, 45) + '...');

webpush.sendNotification(sub, payload)
  .then((res) => {
    console.log('✅ Push Delivered Successfully! Status Code:', res.statusCode);
  })
  .catch((err) => {
    console.error('❌ Push Failed:', err.message || err);
  });
