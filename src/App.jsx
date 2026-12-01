import { useState, useEffect } from 'react';

function encodeState(payload) {
  const json = JSON.stringify(payload);
  const utf8Bytes = encodeURIComponent(json).replace(
    /%([0-9A-F]{2})/g,
    (_, hex) => String.fromCharCode(parseInt(hex, 16))
  );
  return btoa(utf8Bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeState(encoded) {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const json = decodeURIComponent(
    Array.from(binary, (ch) => '%' + ch.charCodeAt(0).toString(16).padStart(2, '0')).join('')
  );
  return JSON.parse(json);
}

function loadInitialGroup() {
  const hash = window.location.hash;
  if (hash.startsWith('#data=')) {
    try {
      const parsed = decodeState(hash.slice(6));
      if (Array.isArray(parsed.members) && parsed.members.length >= 2) {
        return {
          groupName: parsed.groupName || 'Shared Group',
          members: parsed.members,
          expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
        };
      }
    } catch (err) {
      console.error('Invalid share link:', err);
    }
  }
  const saved = localStorage.getItem('splitmate_group_v2');
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch {
      return null;
    }
  }
  return null;
}

export default function App() {
  const [group, setGroup] = useState(loadInitialGroup);
  const [currentUser, setCurrentUser] = useState(
    () => sessionStorage.getItem('splitmate_active_user') || ''
  );

  // Setup form state (when no group exists yet)
  const [setupGroupName, setSetupGroupName] = useState('');
  const [setupNameInput, setSetupNameInput] = useState('');
  const [setupMembers, setSetupMembers] = useState([]);

  // "Who are you?" join-as-new input
  const [joiningName, setJoiningName] = useState('');

  // Expense form state
  const [newMember, setNewMember] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [copied, setCopied] = useState(false);

  // Sync group to localStorage
  useEffect(() => {
    if (group) {
      localStorage.setItem('splitmate_group_v2', JSON.stringify(group));
    } else {
      localStorage.removeItem('splitmate_group_v2');
    }
  }, [group]);

  // Keep default payer aligned with identified user
  useEffect(() => {
    if (currentUser && group?.members.includes(currentUser)) {
      setPaidBy(currentUser);
    }
  }, [currentUser, group]);

  const selectIdentity = (name) => {
    setCurrentUser(name);
    sessionStorage.setItem('splitmate_active_user', name);
  };

  const switchUser = () => {
    setCurrentUser('');
    sessionStorage.removeItem('splitmate_active_user');
  };

  // --- STEP 1: ONBOARDING SETUP HANDLERS ---
  const handleAddSetupMember = (e) => {
    e.preventDefault();
    const trimmed = setupNameInput.trim();
    if (!trimmed || setupMembers.includes(trimmed)) return;
    setSetupMembers([...setupMembers, trimmed]);
    setSetupNameInput('');
  };

  const handleStartGroup = (e) => {
    e.preventDefault();
    if (setupMembers.length < 2) return;
    const newGroup = {
      groupName: setupGroupName.trim() || 'Shared Flat',
      members: setupMembers,
      expenses: [],
    };
    setGroup(newGroup);
  };

  // --- STEP 2: "WHO ARE YOU?" JOIN HANDLER ---
  const handleJoinAsNew = (e) => {
    e.preventDefault();
    const trimmed = joiningName.trim();
    if (!trimmed || !group) return;
    if (!group.members.includes(trimmed)) {
      setGroup({ ...group, members: [...group.members, trimmed] });
    }
    selectIdentity(trimmed);
    setJoiningName('');
  };

  // --- STEP 3: MAIN APP HANDLERS ---
  const handleAddMember = (e) => {
    e.preventDefault();
    const trimmed = newMember.trim();
    if (!trimmed || group.members.includes(trimmed)) return;
    setGroup({ ...group, members: [...group.members, trimmed] });
    setNewMember('');
  };

  const handleAddExpense = (e) => {
    e.preventDefault();
    const value = parseFloat(amount);
    if (!title.trim() || isNaN(value) || value <= 0 || !paidBy) return;

    const now = new Date();
    const formattedDate = now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const formattedTime = now.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
    });

    const newExpense = {
      id: Date.now(),
      title: title.trim(),
      amount: value,
      paidBy,
      addedBy: currentUser,
      createdAt: `${formattedDate} · ${formattedTime}`,
    };

    setGroup({ ...group, expenses: [newExpense, ...group.expenses] });
    setTitle('');
    setAmount('');
  };

  const handleDeleteExpense = (id) => {
    setGroup({
      ...group,
      expenses: group.expenses.filter((exp) => exp.id !== id),
    });
  };

  const handleCopyShareLink = async () => {
    const encoded = encodeState(group);
    const url = `${window.location.origin}${window.location.pathname}#data=${encoded}`;
    window.history.replaceState(null, '', `#data=${encoded}`);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt('Copy this share link:', url);
    }
  };

  const handleResetGroup = () => {
    if (!window.confirm('Start a brand new group? This clears local data.')) return;
    window.history.replaceState(null, '', window.location.pathname);
    switchUser();
    setGroup(null);
    setSetupGroupName('');
    setSetupMembers([]);
  };

  // SCREEN 1: Create Group & Enter Names
  if (!group) {
    return (
      <div style={styles.container}>
        <header style={styles.header}>
          <h1 style={styles.title}>SplitMate</h1>
          <p style={styles.subtitle}>Create a group & enter everyone&apos;s name to begin</p>
        </header>

        <section style={styles.card}>
          <h2 style={styles.sectionTitle}>1. Group Name</h2>
          <input
            style={styles.inputFull}
            placeholder="e.g. WG Hagenberg, Trip..."
            value={setupGroupName}
            onChange={(e) => setSetupGroupName(e.target.value)}
          />

          <h2 style={{ ...styles.sectionTitle, marginTop: '16px' }}>
            2. Add People ({setupMembers.length} added)
          </h2>
          <form onSubmit={handleAddSetupMember} style={styles.rowForm}>
            <input
              style={styles.input}
              placeholder="Enter person's name..."
              value={setupNameInput}
              onChange={(e) => setSetupNameInput(e.target.value)}
            />
            <button style={styles.secondaryBtn} type="submit">Add</button>
          </form>

          {setupMembers.length > 0 && (
            <div style={{ ...styles.tagRow, marginTop: '12px' }}>
              {setupMembers.map((name) => (
                <span key={name} style={styles.tag}>
                  {name}{' '}
                  <button
                    type="button"
                    onClick={() =>
                      setSetupMembers(setupMembers.filter((m) => m !== name))
                    }
                    style={styles.tagRemove}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={handleStartGroup}
            disabled={setupMembers.length < 2}
            style={{
              ...styles.primaryBtn,
              width: '100%',
              marginTop: '16px',
              opacity: setupMembers.length < 2 ? 0.5 : 1,
            }}
          >
            {setupMembers.length < 2
              ? 'Add at least 2 people to start'
              : `Continue to ${setupGroupName.trim() || 'Group'} →`}
          </button>
        </section>
      </div>
    );
  }

  // SCREEN 2: "Who are you?" Gate once connected
  if (!currentUser || !group.members.includes(currentUser)) {
    return (
      <div style={styles.container}>
        <header style={styles.header}>
          <h1 style={styles.title}>{group.groupName}</h1>
          <p style={styles.subtitle}>Connected! Who are you?</p>
        </header>

        <section style={styles.card}>
          <h2 style={styles.sectionTitle}>Tap your name to continue</h2>
          <div style={styles.identityGrid}>
            {group.members.map((member) => (
              <button
                key={member}
                type="button"
                onClick={() => selectIdentity(member)}
                style={styles.identityBtn}
              >
                {member}
              </button>
            ))}
          </div>

          <div style={styles.divider}>or join with a new name</div>

          <form onSubmit={handleJoinAsNew} style={styles.rowForm}>
            <input
              style={styles.input}
              placeholder="Your name..."
              value={joiningName}
              onChange={(e) => setJoiningName(e.target.value)}
            />
            <button style={styles.secondaryBtn} type="submit">Join</button>
          </form>
        </section>
      </div>
    );
  }

  // SCREEN 3: Main Dashboard & Expense History
  const totalSpent = group.expenses.reduce((sum, e) => sum + e.amount, 0);
  const equalShare = group.members.length > 0 ? totalSpent / group.members.length : 0;

  const balances = group.members.map((person) => {
    const paid = group.expenses
      .filter((exp) => exp.paidBy === person)
      .reduce((sum, exp) => sum + exp.amount, 0);
    return { person, paid, net: paid - equalShare };
  });

  const myBalance = balances.find((b) => b.person === currentUser)?.net || 0;

  const calculateSettlements = () => {
    const debtors = balances.filter((b) => b.net < -0.01).map((b) => ({ ...b }));
    const creditors = balances.filter((b) => b.net > 0.01).map((b) => ({ ...b }));
    const transfers = [];
    let i = 0;
    let j = 0;

    while (i < debtors.length && j < creditors.length) {
      const owe = Math.abs(debtors[i].net);
      const owed = creditors[j].net;
      const settled = Math.min(owe, owed);
      transfers.push({
        from: debtors[i].person,
        to: creditors[j].person,
        amount: settled.toFixed(2),
      });
      debtors[i].net += settled;
      creditors[j].net -= settled;
      if (Math.abs(debtors[i].net) < 0.01) i++;
      if (creditors[j].net < 0.01) j++;
    }
    return transfers;
  };

  const settlements = calculateSettlements();

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div style={styles.topBar}>
          <span style={styles.userPill}>
            Hi, <strong>{currentUser}</strong>{' '}
            <button onClick={switchUser} style={styles.linkBtn} type="button">
              (Switch)
            </button>
          </span>
          <button onClick={handleResetGroup} style={styles.linkBtn} type="button">
            New Group
          </button>
        </div>

        <h1 style={styles.title}>{group.groupName}</h1>
        <p style={styles.subtitle}>
          Group Total: €{totalSpent.toFixed(2)} ·{' '}
          <strong style={{ color: myBalance >= 0 ? '#166534' : '#b91c1c' }}>
            {myBalance > 0.01
              ? `You are owed €${myBalance.toFixed(2)}`
              : myBalance < -0.01
              ? `You owe €${Math.abs(myBalance).toFixed(2)}`
              : 'You are settled up'}
          </strong>
        </p>
        <button onClick={handleCopyShareLink} style={styles.shareBtn} type="button">
          {copied ? '✓ Share Link Copied' : 'Share Group Link'}
        </button>
      </header>

      {/* Log Expense */}
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>Log Expense</h2>
        <form onSubmit={handleAddExpense} style={styles.colForm}>
          <input
            style={styles.input}
            placeholder="What was it? (e.g. Hofer groceries)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div style={styles.rowForm}>
            <input
              style={styles.input}
              type="number"
              step="0.01"
              placeholder="Amount (€)"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <select
              style={styles.input}
              value={paidBy}
              onChange={(e) => setPaidBy(e.target.value)}
            >
              {group.members.map((m) => (
                <option key={m} value={m}>
                  Paid by {m === currentUser ? `${m} (You)` : m}
                </option>
              ))}
            </select>
          </div>
          <button style={styles.primaryBtn} type="submit">+ Add Expense</button>
        </form>
      </section>

      {/* Settlements */}
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>Who Owes Whom</h2>
        {settlements.length === 0 ? (
          <p style={styles.muted}>Everyone is settled up!</p>
        ) : (
          settlements.map((s, idx) => (
            <div key={idx} style={styles.settlementRow}>
              <span>
                <strong>{s.from === currentUser ? 'You' : s.from}</strong>{' '}
                {s.from === currentUser ? 'owe' : 'owes'}{' '}
                <strong>{s.to === currentUser ? 'You' : s.to}</strong>
              </span>
              <span style={styles.badge}>€{s.amount}</span>
            </div>
          ))
        )}
      </section>

      {/* Expense History */}
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>
          Expense History ({group.expenses.length})
        </h2>
        {group.expenses.length === 0 ? (
          <p style={styles.muted}>No expenses recorded yet.</p>
        ) : (
          group.expenses.map((exp) => (
            <div key={exp.id} style={styles.expenseRow}>
              <div>
                <div style={{ fontWeight: 600 }}>{exp.title}</div>
                <div style={styles.muted}>
                  Paid by <strong>{exp.paidBy}</strong>
                  {exp.addedBy ? ` · Added by ${exp.addedBy}` : ''}
                </div>
                {exp.createdAt && (
                  <div style={styles.timestamp}>{exp.createdAt}</div>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <strong>€{exp.amount.toFixed(2)}</strong>
                <button
                  onClick={() => handleDeleteExpense(exp.id)}
                  style={styles.deleteBtn}
                  title="Delete expense"
                >
                  ✕
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      {/* Group Members */}
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>Members ({group.members.length})</h2>
        <div style={styles.tagRow}>
          {group.members.map((m) => (
            <span
              key={m}
              style={{
                ...styles.tag,
                background: m === currentUser ? '#dbeafe' : '#f1f5f9',
                color: m === currentUser ? '#1e40af' : '#1e293b',
              }}
            >
              {m === currentUser ? `${m} (You)` : m}
            </span>
          ))}
        </div>
        <form onSubmit={handleAddMember} style={styles.rowForm}>
          <input
            style={styles.input}
            placeholder="Add another person..."
            value={newMember}
            onChange={(e) => setNewMember(e.target.value)}
          />
          <button style={styles.secondaryBtn} type="submit">Add</button>
        </form>
      </section>
    </div>
  );
}

const styles = {
  container: {
    maxWidth: '460px',
    margin: '0 auto',
    padding: '16px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    color: '#1e293b',
  },
  header: { textAlign: 'center', marginBottom: '20px' },
  topBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '12px',
    fontSize: '0.85rem',
  },
  userPill: {
    background: '#f1f5f9',
    padding: '4px 10px',
    borderRadius: '999px',
    color: '#334155',
  },
  linkBtn: {
    border: 'none',
    background: 'transparent',
    color: '#2563eb',
    fontWeight: 600,
    cursor: 'pointer',
    padding: 0,
    fontSize: '0.85rem',
  },
  title: { margin: 0, fontSize: '1.8rem', color: '#0f172a' },
  subtitle: { margin: '6px 0 12px', color: '#64748b', fontWeight: 500 },
  shareBtn: {
    padding: '8px 16px',
    borderRadius: '999px',
    border: '1px solid #cbd5e1',
    background: '#f8fafc',
    color: '#0f172a',
    fontWeight: 600,
    fontSize: '0.85rem',
    cursor: 'pointer',
  },
  card: {
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    padding: '16px',
    marginBottom: '14px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
  },
  sectionTitle: { margin: '0 0 12px', fontSize: '1rem', color: '#334155' },
  identityGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '10px',
  },
  identityBtn: {
    padding: '14px 12px',
    borderRadius: '10px',
    border: '1px solid #cbd5e1',
    background: '#f8fafc',
    color: '#0f172a',
    fontWeight: 600,
    fontSize: '1rem',
    cursor: 'pointer',
  },
  divider: {
    textAlign: 'center',
    color: '#94a3b8',
    fontSize: '0.8rem',
    margin: '16px 0 12px',
  },
  tagRow: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' },
  tag: {
    background: '#f1f5f9',
    padding: '5px 10px',
    borderRadius: '999px',
    fontSize: '0.85rem',
    fontWeight: 500,
  },
  tagRemove: {
    border: 'none',
    background: 'transparent',
    color: '#64748b',
    fontWeight: 700,
    cursor: 'pointer',
    marginLeft: '4px',
  },
  rowForm: { display: 'flex', gap: '8px' },
  colForm: { display: 'flex', flexDirection: 'column', gap: '8px' },
  input: {
    flex: 1,
    padding: '10px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.95rem',
  },
  inputFull: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.95rem',
  },
  primaryBtn: {
    padding: '11px',
    borderRadius: '8px',
    border: 'none',
    background: '#2563eb',
    color: '#fff',
    fontWeight: 600,
    fontSize: '1rem',
    cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '10px 14px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    background: '#f8fafc',
    fontWeight: 600,
    cursor: 'pointer',
  },
  settlementRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '8px 0',
    borderBottom: '1px solid #f1f5f9',
  },
  badge: {
    background: '#dcfce7',
    color: '#166534',
    padding: '4px 10px',
    borderRadius: '8px',
    fontWeight: 700,
  },
  expenseRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 0',
    borderBottom: '1px solid #f1f5f9',
  },
  deleteBtn: {
    border: 'none',
    background: 'transparent',
    color: '#94a3b8',
    cursor: 'pointer',
    fontSize: '1rem',
  },
  muted: { color: '#64748b', fontSize: '0.85rem', margin: 0 },
  timestamp: { color: '#94a3b8', fontSize: '0.75rem', marginTop: '2px' },
};