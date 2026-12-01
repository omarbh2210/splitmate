import { useState, useEffect, useCallback } from 'react';
import { supabase } from './supabaseClient';

function slugifyRoom(name) {
  const base = (name || 'group')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const suffix = Math.random().toString(36).substring(2, 6);
  return `${base || 'room'}-${suffix}`;
}

function getRoomCodeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get('room') || localStorage.getItem('splitmate_last_room') || '';
}

function formatNow() {
  const now = new Date();
  const date = now.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const time = now.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${date} · ${time}`;
}

export default function App() {
  const [roomCode, setRoomCode] = useState(getRoomCodeFromUrl);
  const [group, setGroup] = useState(null);
  const [loading, setLoading] = useState(Boolean(getRoomCodeFromUrl()));
  const [errorMsg, setErrorMsg] = useState('');

  const [currentUser, setCurrentUser] = useState(
    () => sessionStorage.getItem('splitmate_active_user') || ''
  );

  // Setup form state (when creating a new room)
  const [setupGroupName, setSetupGroupName] = useState('');
  const [setupNameInput, setSetupNameInput] = useState('');
  const [setupMembers, setSetupMembers] = useState([]);
  const [creating, setCreating] = useState(false);

  // "Who are you?" join-as-new input
  const [joiningName, setJoiningName] = useState('');

  // Expense form state
  const [newMember, setNewMember] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [splitMode, setSplitMode] = useState('equal'); // 'equal' | 'direct'
  const [owedBy, setOwedBy] = useState('');
  const [copied, setCopied] = useState(false);

  // Custom partial payment amounts keyed by "from->to"
  const [partialAmounts, setPartialAmounts] = useState({});

  const fetchGroup = useCallback(async (code) => {
    if (!code) {
      setLoading(false);
      return;
    }
    const { data, error } = await supabase
      .from('groups')
      .select('*')
      .eq('room_code', code)
      .maybeSingle();

    if (error) {
      setErrorMsg('Could not connect to database. Check your Supabase keys.');
    } else if (!data) {
      setErrorMsg('Room not found. Create a new group below.');
      localStorage.removeItem('splitmate_last_room');
      window.history.replaceState(null, '', window.location.pathname);
      setRoomCode('');
      setGroup(null);
    } else {
      setErrorMsg('');
      setGroup({
        roomCode: data.room_code,
        groupName: data.group_name,
        members: data.members || [],
        expenses: data.expenses || [],
      });
      localStorage.setItem('splitmate_last_room', data.room_code);
    }
    setLoading(false);
  }, []);

  // Initial load + realtime subscription
  useEffect(() => {
    if (!roomCode) {
      setLoading(false);
      return;
    }
    fetchGroup(roomCode);

    const channel = supabase
      .channel(`room-${roomCode}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'groups',
          filter: `room_code=eq.${roomCode}`,
        },
        (payload) => {
          const updated = payload.new;
          setGroup({
            roomCode: updated.room_code,
            groupName: updated.group_name,
            members: updated.members || [],
            expenses: updated.expenses || [],
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [roomCode, fetchGroup]);

  useEffect(() => {
    if (!group?.members?.length) return;
    if (currentUser && group.members.includes(currentUser)) {
      setPaidBy(currentUser);
      const other = group.members.find((m) => m !== currentUser) || group.members[0];
      setOwedBy((prev) => (prev && prev !== currentUser && group.members.includes(prev) ? prev : other));
    } else if (!paidBy) {
      setPaidBy(group.members[0]);
      setOwedBy(group.members[1] || group.members[0]);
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

  const saveGroupToDb = async (updatedGroup) => {
    setGroup(updatedGroup);
    const { error } = await supabase
      .from('groups')
      .update({
        group_name: updatedGroup.groupName,
        members: updatedGroup.members,
        expenses: updatedGroup.expenses,
        updated_at: new Date().toISOString(),
      })
      .eq('room_code', updatedGroup.roomCode);

    if (error) {
      setErrorMsg('Failed to sync change. Check your internet connection.');
    }
  };

  // --- STEP 1: ONBOARDING SETUP HANDLERS ---
  const handleAddSetupMember = (e) => {
    e.preventDefault();
    const trimmed = setupNameInput.trim();
    if (!trimmed || setupMembers.includes(trimmed)) return;
    setSetupMembers([...setupMembers, trimmed]);
    setSetupNameInput('');
  };

  const handleStartGroup = async (e) => {
    e.preventDefault();
    if (setupMembers.length < 2 || creating) return;
    setCreating(true);
    setErrorMsg('');

    const name = setupGroupName.trim() || 'Shared Flat';
    const code = slugifyRoom(name);

    const { error } = await supabase.from('groups').insert({
      room_code: code,
      group_name: name,
      members: setupMembers,
      expenses: [],
    });

    setCreating(false);

    if (error) {
      setErrorMsg(`Could not create group: ${error.message}`);
      return;
    }

    window.history.replaceState(null, '', `?room=${code}`);
    localStorage.setItem('splitmate_last_room', code);
    setRoomCode(code);
    setGroup({
      roomCode: code,
      groupName: name,
      members: setupMembers,
      expenses: [],
    });
  };

  // --- STEP 2: "WHO ARE YOU?" JOIN HANDLER ---
  const handleJoinAsNew = async (e) => {
    e.preventDefault();
    const trimmed = joiningName.trim();
    if (!trimmed || !group) return;
    if (!group.members.includes(trimmed)) {
      await saveGroupToDb({
        ...group,
        members: [...group.members, trimmed],
      });
    }
    selectIdentity(trimmed);
    setJoiningName('');
  };

  // --- STEP 3: MAIN APP HANDLERS ---
  const handleAddMember = async (e) => {
    e.preventDefault();
    const trimmed = newMember.trim();
    if (!trimmed || group.members.includes(trimmed)) return;
    await saveGroupToDb({
      ...group,
      members: [...group.members, trimmed],
    });
    setNewMember('');
  };

  const handleAddExpense = async (e) => {
    e.preventDefault();
    const value = parseFloat(amount);
    if (!title.trim() || isNaN(value) || value <= 0 || !paidBy) return;
    if (splitMode === 'direct' && (!owedBy || owedBy === paidBy)) return;

    const newExpense = {
      id: Date.now(),
      type: 'expense',
      splitMode,
      owedBy: splitMode === 'direct' ? owedBy : null,
      title: title.trim(),
      amount: value,
      paidBy,
      addedBy: currentUser,
      createdAt: formatNow(),
    };

    await saveGroupToDb({
      ...group,
      expenses: [newExpense, ...group.expenses],
    });
    setTitle('');
    setAmount('');
  };

  // Record a full or partial payment between two members
  const handleSettleDebt = async (fromPerson, toPerson, rawValue, maxOwed) => {
    const parsed = parseFloat(rawValue);
    if (isNaN(parsed) || parsed <= 0) return;
    const paidAmount = Math.min(parsed, maxOwed);
    const isPartial = paidAmount < maxOwed - 0.01;

    const settlementEntry = {
      id: Date.now(),
      type: 'settlement',
      title: isPartial
        ? `${fromPerson} paid ${toPerson} (partial of €${maxOwed.toFixed(2)})`
        : `${fromPerson} paid ${toPerson}`,
      amount: paidAmount,
      paidBy: fromPerson,
      paidTo: toPerson,
      addedBy: currentUser,
      createdAt: formatNow(),
    };

    const key = `${fromPerson}->${toPerson}`;
    setPartialAmounts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    await saveGroupToDb({
      ...group,
      expenses: [settlementEntry, ...group.expenses],
    });
  };

  const handleDeleteExpense = async (id) => {
    await saveGroupToDb({
      ...group,
      expenses: group.expenses.filter((exp) => exp.id !== id),
    });
  };

  const handleCopyShareLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${group.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt('Copy this room link:', url);
    }
  };

  const handleLeaveOrNewGroup = () => {
    if (!window.confirm('Leave this room and start or open another group?')) return;
    window.history.replaceState(null, '', window.location.pathname);
    localStorage.removeItem('splitmate_last_room');
    switchUser();
    setRoomCode('');
    setGroup(null);
    setSetupGroupName('');
    setSetupMembers([]);
  };

  if (loading) {
    return (
      <div style={styles.container}>
        <p style={{ textAlign: 'center', marginTop: '60px', color: '#64748b' }}>
          Loading group...
        </p>
      </div>
    );
  }

  // SCREEN 1: Create Group & Enter Names
  if (!group) {
    return (
      <div style={styles.container}>
        <header style={styles.header}>
          <h1 style={styles.title}>SplitMate</h1>
          <p style={styles.subtitle}>Create a live shared group & enter names to begin</p>
        </header>

        {errorMsg && <div style={styles.errorBanner}>{errorMsg}</div>}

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
            disabled={setupMembers.length < 2 || creating}
            style={{
              ...styles.primaryBtn,
              width: '100%',
              marginTop: '16px',
              opacity: setupMembers.length < 2 || creating ? 0.5 : 1,
            }}
          >
            {creating
              ? 'Creating room...'
              : setupMembers.length < 2
              ? 'Add at least 2 people to start'
              : `Create ${setupGroupName.trim() || 'Group'} →`}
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

  // SCREEN 3: Main Dashboard & Live History
  const realExpenses = group.expenses.filter((e) => e.type !== 'settlement');
  const settlementsLog = group.expenses.filter((e) => e.type === 'settlement');
  const totalSpent = realExpenses.reduce((sum, e) => sum + e.amount, 0);

  // Compute net balance per person (positive = owed money, negative = owes money)
  const netMap = Object.fromEntries(group.members.map((m) => [m, 0]));
  const memberCount = group.members.length;

  for (const exp of realExpenses) {
    if (exp.splitMode === 'direct' && exp.owedBy && exp.owedBy !== exp.paidBy) {
      // Full amount paid for one specific person
      netMap[exp.paidBy] = (netMap[exp.paidBy] || 0) + exp.amount;
      netMap[exp.owedBy] = (netMap[exp.owedBy] || 0) - exp.amount;
    } else if (memberCount > 0) {
      // Split equally across all members
      const share = exp.amount / memberCount;
      for (const m of group.members) {
        netMap[m] = (netMap[m] || 0) - share;
      }
      netMap[exp.paidBy] = (netMap[exp.paidBy] || 0) + exp.amount;
    }
  }

  for (const s of settlementsLog) {
    netMap[s.paidBy] = (netMap[s.paidBy] || 0) + s.amount;
    netMap[s.paidTo] = (netMap[s.paidTo] || 0) - s.amount;
  }

  const balances = group.members.map((person) => ({
    person,
    net: netMap[person] || 0,
  }));

  const myBalance = netMap[currentUser] || 0;
  const directRecipients = group.members.filter((m) => m !== paidBy);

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
        amountNum: settled,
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
          <button onClick={handleLeaveOrNewGroup} style={styles.linkBtn} type="button">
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
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
          <button onClick={handleCopyShareLink} style={styles.shareBtn} type="button">
            {copied ? '✓ Room Link Copied' : 'Share Room Link'}
          </button>
          <button
            onClick={() => fetchGroup(group.roomCode)}
            style={styles.shareBtn}
            type="button"
            title="Refresh latest expenses"
          >
            ↻ Refresh
          </button>
        </div>
      </header>

      {errorMsg && <div style={styles.errorBanner}>{errorMsg}</div>}

      {/* Log Expense */}
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>Log Expense</h2>
        <form onSubmit={handleAddExpense} style={styles.colForm}>
          <input
            style={styles.input}
            placeholder="What was it? (e.g. Hofer groceries, X's item)"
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
              onChange={(e) => {
                const nextPayer = e.target.value;
                setPaidBy(nextPayer);
                if (owedBy === nextPayer) {
                  const fallback = group.members.find((m) => m !== nextPayer) || '';
                  setOwedBy(fallback);
                }
              }}
            >
              {group.members.map((m) => (
                <option key={m} value={m}>
                  Paid by {m === currentUser ? `${m} (You)` : m}
                </option>
              ))}
            </select>
          </div>

          {/* Equal split vs Full amount for one person */}
          <div style={styles.modeToggle}>
            <button
              type="button"
              onClick={() => setSplitMode('equal')}
              style={{
                ...styles.modeBtn,
                background: splitMode === 'equal' ? '#eff6ff' : '#f8fafc',
                borderColor: splitMode === 'equal' ? '#2563eb' : '#cbd5e1',
                color: splitMode === 'equal' ? '#1d4ed8' : '#475569',
              }}
            >
              Split Equally
            </button>
            <button
              type="button"
              onClick={() => setSplitMode('direct')}
              style={{
                ...styles.modeBtn,
                background: splitMode === 'direct' ? '#eff6ff' : '#f8fafc',
                borderColor: splitMode === 'direct' ? '#2563eb' : '#cbd5e1',
                color: splitMode === 'direct' ? '#1d4ed8' : '#475569',
              }}
            >
              Full For One Person
            </button>
          </div>

          {splitMode === 'direct' && (
            <select
              style={styles.input}
              value={owedBy}
              onChange={(e) => setOwedBy(e.target.value)}
            >
              {directRecipients.map((m) => (
                <option key={m} value={m}>
                  Full amount for {m === currentUser ? `${m} (You)` : m}
                </option>
              ))}
            </select>
          )}

          <button style={styles.primaryBtn} type="submit">+ Add Expense</button>
        </form>
      </section>

      {/* Settlements */}
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>Who Owes Whom</h2>
        {settlements.length === 0 ? (
          <p style={styles.muted}>Everyone is settled up!</p>
        ) : (
          settlements.map((s, idx) => {
            const key = `${s.from}->${s.to}`;
            const inputVal = partialAmounts[key] ?? s.amount;
            return (
              <div key={idx} style={styles.settlementRow}>
                <span>
                  <strong>{s.from === currentUser ? 'You' : s.from}</strong>{' '}
                  {s.from === currentUser ? 'owe' : 'owes'}{' '}
                  <strong>{s.to === currentUser ? 'You' : s.to}</strong>{' '}
                  <span style={styles.badge}>€{s.amount}</span>
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={s.amountNum}
                    value={inputVal}
                    onChange={(e) =>
                      setPartialAmounts((prev) => ({ ...prev, [key]: e.target.value }))
                    }
                    style={styles.partialInput}
                    aria-label={`Payment amount from ${s.from} to ${s.to}`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleSettleDebt(s.from, s.to, inputVal, s.amountNum)
                    }
                    style={styles.settleBtn}
                  >
                    ✓ Pay
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Expense & Payment History */}
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>
          History ({group.expenses.length})
        </h2>
        {group.expenses.length === 0 ? (
          <p style={styles.muted}>No expenses or payments recorded yet.</p>
        ) : (
          group.expenses.map((exp) => {
            const isSettlement = exp.type === 'settlement';
            const isDirect = !isSettlement && exp.splitMode === 'direct' && exp.owedBy;
            return (
              <div
                key={exp.id}
                style={{
                  ...styles.expenseRow,
                  background: isSettlement ? '#f0fdf4' : 'transparent',
                  padding: isSettlement ? '10px 8px' : '10px 0',
                  borderRadius: isSettlement ? '8px' : 0,
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {isSettlement && (
                      <span style={styles.paymentPill}>Payment</span>
                    )}
                    {isDirect && (
                      <span style={styles.directPill}>Full for {exp.owedBy}</span>
                    )}
                    {exp.title}
                  </div>
                  <div style={styles.muted}>
                    {isSettlement
                      ? `Settled by ${exp.paidBy} → ${exp.paidTo}`
                      : isDirect
                      ? `Paid by ${exp.paidBy} for ${exp.owedBy} (full amount)`
                      : `Paid by ${exp.paidBy} (split equally)`}
                    {exp.addedBy ? ` · Logged by ${exp.addedBy}` : ''}
                  </div>
                  {exp.createdAt && (
                    <div style={styles.timestamp}>{exp.createdAt}</div>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <strong style={{ color: isSettlement ? '#166534' : '#0f172a' }}>
                    €{exp.amount.toFixed(2)}
                  </strong>
                  <button
                    onClick={() => handleDeleteExpense(exp.id)}
                    style={styles.deleteBtn}
                    title="Delete entry"
                  >
                    ✕
                  </button>
                </div>
              </div>
            );
          })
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
  errorBanner: {
    background: '#fee2e2',
    color: '#991b1b',
    padding: '10px 14px',
    borderRadius: '8px',
    marginBottom: '14px',
    fontSize: '0.85rem',
    textAlign: 'center',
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
  modeToggle: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '8px',
  },
  modeBtn: {
    padding: '8px 10px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontWeight: 600,
    fontSize: '0.85rem',
    cursor: 'pointer',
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
    gap: '8px',
    padding: '8px 0',
    borderBottom: '1px solid #f1f5f9',
  },
  badge: {
    background: '#dcfce7',
    color: '#166534',
    padding: '3px 8px',
    borderRadius: '8px',
    fontWeight: 700,
    fontSize: '0.85rem',
  },
  partialInput: {
    width: '72px',
    padding: '4px 6px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '0.85rem',
    textAlign: 'right',
  },
  settleBtn: {
    padding: '5px 10px',
    borderRadius: '8px',
    border: '1px solid #2563eb',
    background: '#eff6ff',
    color: '#1d4ed8',
    fontWeight: 600,
    fontSize: '0.8rem',
    cursor: 'pointer',
  },
  paymentPill: {
    display: 'inline-block',
    background: '#dcfce7',
    color: '#166534',
    fontSize: '0.7rem',
    fontWeight: 700,
    padding: '2px 6px',
    borderRadius: '6px',
    marginRight: '6px',
    verticalAlign: 'middle',
  },
  directPill: {
    display: 'inline-block',
    background: '#fef3c7',
    color: '#92400e',
    fontSize: '0.7rem',
    fontWeight: 700,
    padding: '2px 6px',
    borderRadius: '6px',
    marginRight: '6px',
    verticalAlign: 'middle',
  },
  expenseRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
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