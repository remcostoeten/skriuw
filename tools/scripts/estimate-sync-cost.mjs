const PRICE = {
  plan: 5,
  workerRequest: 0.3 / 1e6,
  workerCpuMs: 0.02 / 1e6,
  objectRequest: 0.15 / 1e6,
  objectGbSecond: 12.5 / 1e6,
  objectRowRead: 0.001 / 1e6,
  objectRowWritten: 1 / 1e6,
  objectGbMonth: 0.2,
  d1RowRead: 0.001 / 1e6,
  d1RowWritten: 1 / 1e6,
  d1GbMonth: 0.75,
  r2GbMonth: 0.0185,
  r2ClassA: 4.5 / 1e6,
  r2ClassB: 0.36 / 1e6,
  logIngestGb: 0.25,
  logStoreGbMonth: 0.1,
};

const INCLUDED = {
  workerRequest: 10e6,
  workerCpuMs: 30e6,
  objectRequest: 1e6,
  objectGbSecond: 400_000,
  objectRowRead: 25e9,
  objectRowWritten: 50e6,
  objectGbMonth: 5,
  d1RowRead: 25e9,
  d1RowWritten: 50e6,
  d1GbMonth: 5,
  r2GbMonth: 10,
  r2ClassA: 1e6,
  r2ClassB: 10e6,
  logIngestGb: 50,
  logStoreGbMonth: 10,
};

const ASSUMED = {
  cpuMsPerRequest: 5,
  objectActiveMsPerRequest: 10,
  objectGb: 0.128,
  d1RowsReadPerRequest: 7,
  objectRowsReadPerRequest: 6,
  rowsWrittenPerOperation: 11,
  rowsWrittenPerAcknowledgement: 2,
  operationsPerPush: 1.5,
  logBytesPerRequest: 1_500,
  logRetentionDays: 7,
  d1BytesPerAccount: 10_000,
};

const POLLS_PER_CONNECTED_HOUR = 60;

const PROFILES = [
  {
    name: "Light",
    description: "1 device connected 2 h a day, 20 days, 50 saves a day",
    deviceHours: [40],
    activeDays: 20,
    pushesPerDay: 50,
    otherDevicesConnected: 0,
    chunkUploads: 50,
    mediaGb: 0.1,
    objectGb: 0.005,
  },
  {
    name: "Typical",
    description: "desktop 8 h and a second device 1 h a day, 22 days, 200 saves a day",
    deviceHours: [176, 22],
    activeDays: 22,
    pushesPerDay: 200,
    otherDevicesConnected: 0.125,
    chunkUploads: 600,
    mediaGb: 0.6,
    objectGb: 0.03,
  },
  {
    name: "Heavy",
    description: "3 devices connected all month, 1,000 saves a day, storage at the 2 GB cap",
    deviceHours: [720, 720, 720],
    activeDays: 30,
    pushesPerDay: 1_000,
    otherDevicesConnected: 2,
    chunkUploads: 5_000,
    mediaGb: 2,
    objectGb: 0.2,
  },
];

function usage(profile) {
  const hours = profile.deviceHours.reduce((sum, value) => sum + value, 0);
  const pushes = profile.pushesPerDay * profile.activeDays;
  const wakes = pushes * profile.otherDevicesConnected;
  const polls = hours * POLLS_PER_CONNECTED_HOUR;
  const acknowledgements = hours + pushes + wakes;
  const chunkRequests = profile.chunkUploads * 2;
  const reconnects = profile.deviceHours.length * profile.activeDays * 10;
  const requests = polls + pushes * 2 + wakes + acknowledgements + chunkRequests + reconnects;
  const objectRequests = requests + profile.chunkUploads;
  const logGb = (requests * ASSUMED.logBytesPerRequest) / 1e9;
  return {
    polls,
    pushes,
    requests,
    workerRequest: requests,
    workerCpuMs: requests * ASSUMED.cpuMsPerRequest,
    objectRequest: objectRequests,
    objectGbSecond: (objectRequests * ASSUMED.objectActiveMsPerRequest * ASSUMED.objectGb) / 1_000,
    objectRowRead: objectRequests * ASSUMED.objectRowsReadPerRequest,
    objectRowWritten:
      pushes * ASSUMED.operationsPerPush * ASSUMED.rowsWrittenPerOperation +
      acknowledgements * ASSUMED.rowsWrittenPerAcknowledgement,
    objectGbMonth: profile.objectGb,
    d1RowRead: requests * ASSUMED.d1RowsReadPerRequest,
    d1RowWritten: profile.deviceHours.length * profile.activeDays,
    d1GbMonth: ASSUMED.d1BytesPerAccount / 1e9,
    r2GbMonth: profile.mediaGb,
    r2ClassA: profile.chunkUploads,
    r2ClassB: profile.chunkUploads * 3,
    logIngestGb: logGb,
    logStoreGbMonth: (logGb * ASSUMED.logRetentionDays) / 30,
  };
}

function marginalCost(used) {
  return Object.keys(INCLUDED).reduce((sum, key) => sum + used[key] * PRICE[key], 0);
}

function monthlyBill(used, accounts) {
  return Object.keys(INCLUDED).reduce(
    (sum, key) => sum + Math.max(0, used[key] * accounts - INCLUDED[key]) * PRICE[key],
    PRICE.plan,
  );
}

function firstAllowanceReached(used) {
  return Object.keys(INCLUDED)
    .filter((key) => used[key] > 0)
    .map((key) => ({ key, accounts: Math.floor(INCLUDED[key] / used[key]) }))
    .sort((left, right) => left.accounts - right.accounts)[0];
}

function money(value) {
  return `$${value.toFixed(value < 1 ? 3 : 2)}`;
}

function count(value) {
  return Math.round(value).toLocaleString("en-US");
}

for (const profile of PROFILES) {
  const used = usage(profile);
  console.log(`\n## ${profile.name}: ${profile.description}`);
  console.log(`requests ${count(used.requests)}, idle polls ${count(used.polls)}`);
  for (const key of Object.keys(INCLUDED)) {
    console.log(`${key}\t${used[key].toPrecision(3)}\t${money(used[key] * PRICE[key])}`);
  }
  console.log(`marginal per account ${money(marginalCost(used))}`);
  const first = firstAllowanceReached(used);
  console.log(`first allowance reached: ${first.key} at ${count(first.accounts)} accounts`);
  for (const accounts of [10, 100, 1_000, 10_000]) {
    console.log(`bill at ${count(accounts)} accounts ${money(monthlyBill(used, accounts))}`);
  }
}
