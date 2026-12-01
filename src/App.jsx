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

export default function App() {
  const [members, setMembers] = useState(() => {
    const saved = localStorage.getItem('splitmate_members');
    return saved ? JSON.parse(saved) : ['You', 'Flatmate'];
  });
  const [expenses, setExpenses] = useState(() => {
    const saved = localStorage.getItem('splitmate_expenses');
    return saved ? JSON.parse(saved) : [];
  });

  const [newMember, setNewMember] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [paidBy, setPaidBy] = useState(members[0] || '');
  const [copied, setCopied] = useState(false);

  // Load state from URL hash (#data=...) if present
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith('#data=')) return;
    try {
      const parsed = decodeState(hash.slice(6));
      if (Array.isArray(parsed.members) && parsed.members.length > 0) {
        setMembers(parsed.members);
        setPaidBy(parsed.members[0]);
      }
      if (Array.isArray(parsed.expenses)) {
        setExpenses(parsed.expenses);
      }
    } catch (err) {
      console.error('Invalid share link data:', err);
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('splitmate_members', JSON.stringify(members));
  }, [members]);

  useEffect(() => {
    localStorage.setItem('splitmate_expenses', JSON.stringify(expenses));
  }, [expenses]);

  const handleCopyShareLink = async () => {
    const encoded = encodeState({ members, expenses });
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

  const addMember = (e) => {
    e.preventDefault();
    const trimmed = newMember.trim();
    if (!trimmed || members.includes(trimmed)) return;
    const updated = [...members, trimmed];
    setMembers(updated);
    if (!paidBy) setPaidBy(trimmed);
    setNewMember('');
  };

  const addExpense = (e) => {
    e.preventDefault();
    const value = parseFloat(amount);
    if (!title.trim() || isNaN(value) || value <= 0 || !paidBy) return;
    setExpenses([
      { id: Date.now(), title: title.trim(), amount: value, paidBy },
      ...expenses,
    ]);
    setTitle('');
    setAmount('');
  };

  const deleteExpense = (id) => {
    setExpenses(expenses.filter((exp) => exp.id !== id));
  };

  const calculateSettlements = () => {
    if (members.length === 0) return [];
    const total = expenses.reduce((sum, exp) => sum + exp.amount, 0);
    const share = total / members.length;

    const balances = members.map((person) => {
      const paid = expenses
        .filter((exp) => exp.paidBy === person)
        .reduce((sum, exp) => sum + exp.amount, 0);
      return { person, net: paid - share };
    });

    const debtors = balances.filter((b) => b.net < -0.01).map((b) => ({ ...b }));
    const creditors = balances.filter((b) => b.net > 0.01).map((b) => ({ ...b }));
    const transfers = [];

    let i = 0, j = 0;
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
  const totalSpent = expenses.reduce((sum, e) => sum + e.amount, 0);

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <h1 style={styles.title}>SplitMate</h1>
        <p style={styles.subtitle}>Total Spent: €{totalSpent.toFixed(2)}</p>
        <button onClick={handleCopyShareLink} style={styles.shareBtn} type="button">
          {copied ? '✓ Share Link Copied' : 'Copy Share Link'}
        </button>
      </header>

      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>People ({members.length})</h2>
        <div style={styles.tagRow}>
          {members.map((m) => (
            <span key={m} style={styles.tag}>{m}</span>
          ))}
        </div>
        <form onSubmit={addMember} style={styles.rowForm}>
          <input
            style={styles.input}
            placeholder="Add person..."
            value={newMember}
            onChange={(e) => setNewMember(e.target.value)}
          />
          <button style={styles.secondaryBtn} type="submit">Add</button>
        </form>
      </section>

      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>Log Expense</h2>
        <form onSubmit={addExpense} style={styles.colForm}>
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
              {members.map((m) => (
                <option key={m} value={m}>Paid by {m}</option>
              ))}
            </select>
          </div>
          <button style={styles.primaryBtn} type="submit">+ Add Expense</button>
        </form>
      </section>

      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>Settlements</h2>
        {settlements.length === 0 ? (
          <p style={styles.muted}>Everyone is settled up!</p>
        ) : (
          settlements.map((s, idx) => (
            <div key={idx} style={styles.settlementRow}>
              <span><strong>{s.from}</strong> owes <strong>{s.to}</strong></span>
              <span style={styles.badge}>€{s.amount}</span>
            </div>
          ))
        )}
      </section>

      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>History</h2>
        {expenses.length === 0 ? (
          <p style={styles.muted}>No expenses logged yet.</p>
        ) : (
          expenses.map((exp) => (
            <div key={exp.id} style={styles.expenseRow}>
              <div>
                <div style={{ fontWeight: 600 }}>{exp.title}</div>
                <div style={styles.muted}>Paid by {exp.paidBy}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <strong>€{exp.amount.toFixed(2)}</strong>
                <button
                  onClick={() => deleteExpense(exp.id)}
                  style={styles.deleteBtn}
                  title="Delete"
                >
                  ✕
                </button>
              </div>
            </div>
          ))
        )}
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
  title: { margin: 0, fontSize: '1.8rem', color: '#0f172a' },
  subtitle: { margin: '4px 0 10px', color: '#64748b', fontWeight: 500 },
  shareBtn: {
    padding: '7px 14px',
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
  tagRow: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' },
  tag: {
    background: '#f1f5f9',
    padding: '4px 10px',
    borderRadius: '999px',
    fontSize: '0.85rem',
    fontWeight: 500,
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
};