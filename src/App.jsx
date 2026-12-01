import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from './supabaseClient';

const CATEGORIES = ['Groceries', 'Bills', 'Household', 'Food', 'Transport', 'Other'];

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

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export default function App() {
  const [roomCode, setRoomCode] = useState(getRoomCodeFromUrl);
  const [group, setGroup] = useState(null);
  const [loading, setLoading] = useState(Boolean(getRoomCodeFromUrl()));
  const [errorMsg, setErrorMsg] = useState('');
  const [activeTab, setActiveTab] = useState('expenses'); // 'expenses' | 'shopping' | 'recurring' | 'members'

  const [currentUser, setCurrentUser] = useState(
    () => sessionStorage.getItem('splitmate_active_user') || ''
  );

  // Setup form state
  const [setupGroupName, setSetupGroupName] = useState('');
  const [setupNameInput, setSetupNameInput] = useState('');
  const [setupMembers, setSetupMembers] = useState([]);
  const [creating, setCreating] = useState(false);

  // "Who are you?" join-as-new input
  const [joiningName, setJoiningName] = useState('');

  // Expense form state
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Groceries');
  const [paidBy, setPaidBy] = useState('');
  const [splitMode, setSplitMode] = useState('equal'); // 'equal' | 'selected' | 'direct' | 'custom'
  const [owedBy, setOwedBy] = useState('');
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [customSplits, setCustomSplits] = useState({});
  const [saveAsRecurring, setSaveAsRecurring] = useState(false);

  // Settlements & search
  const [partialAmounts, setPartialAmounts] = useState({});
  const [historyFilter, setHistoryFilter] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  // Shopping list state
  const [shopItemInput, setShopItemInput] = useState('');
  const [buyingItem, setBuyingItem] = useState(null);
  const [buyPrice, setBuyPrice] = useState('');

  // Recurring bill form state
  const [recTitle, setRecTitle] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recCategory, setRecCategory] = useState('Bills');
  const [recPaidBy, setRecPaidBy] = useState('');

  // Member & IBAN management
  const [newMember, setNewMember] = useState('');
  const [ibanInput, setIbanInput] = useState('');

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

  // Extract metadata record (shoppingList, recurringBills, ibans) stored inside expenses array
  const metaRecord = useMemo(() => {
    const found = group?.expenses?.find((e) => e.type === 'meta');
    return {
      id: found?.id || 'flat_meta',
      type: 'meta',
      shoppingList: found?.shoppingList || [],
      recurringBills: found?.recurringBills || [],
      ibans: found?.ibans || {},
    };
  }, [group]);

  useEffect(() => {
    if (!group?.members?.length) return;
    setSelectedMembers((prev) =>
      prev.length > 0 ? prev.filter((m) => group.members.includes(m)) : [...group.members]
    );
    if (currentUser && group.members.includes(currentUser)) {
      setPaidBy(currentUser);
      setRecPaidBy(currentUser);
      setIbanInput(metaRecord.ibans[currentUser] || '');
      const other = group.members.find((m) => m !== currentUser) || group.members[0];
      setOwedBy((prev) =>
        prev && prev !== currentUser && group.members.includes(prev) ? prev : other
      );
    } else if (!paidBy) {
      setPaidBy(group.members[0]);
      setRecPaidBy(group.members[0]);
      setOwedBy(group.members[1] || group.members[0]);
    }
  }, [currentUser, group, metaRecord.ibans]);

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

  const updateMeta = async (updater, extraEntries = []) => {
    const nextMeta = updater(metaRecord);
    const nonMeta = (group.expenses || []).filter((e) => e.type !== 'meta');
    await saveGroupToDb({
      ...group,
      expenses: [...extraEntries, ...nonMeta, nextMeta],
    });
  };

  // --- SETUP HANDLERS ---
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

  // --- EXPENSE HANDLERS ---
  const toggleMemberSelection = (member) => {
    setSelectedMembers((prev) =>
      prev.includes(member) ? prev.filter((m) => m !== member) : [...prev, member]
    );
  };

  const handleAddExpense = async (e) => {
    e.preventDefault();
    const value = parseFloat(amount);
    if (!title.trim() || isNaN(value) || value <= 0 || !paidBy) return;

    if (splitMode === 'direct' && (!owedBy || owedBy === paidBy)) return;
    if (splitMode === 'selected' && selectedMembers.length === 0) return;

    let normalizedCustom = null;
    if (splitMode === 'custom') {
      normalizedCustom = {};
      let sum = 0;
      for (const m of group.members) {
        const v = parseFloat(customSplits[m] || '0');
        if (v > 0) {
          normalizedCustom[m] = v;
          sum += v;
        }
      }
      if (Math.abs(sum - value) > 0.05) {
        setErrorMsg(`Custom amounts (€${sum.toFixed(2)}) must equal total (€${value.toFixed(2)}).`);
        return;
      }
    }

    setErrorMsg('');
    const newExpense = {
      id: Date.now(),
      type: 'expense',
      splitMode,
      owedBy: splitMode === 'direct' ? owedBy : null,
      participants: splitMode === 'selected' ? selectedMembers : null,
      customSplits: normalizedCustom,
      category,
      title: title.trim(),
      amount: value,
      paidBy,
      addedBy: currentUser,
      createdAt: formatNow(),
    };

    if (saveAsRecurring) {
      const newRec = {
        id: Date.now() + 1,
        title: title.trim(),
        amount: value,
        category,
        paidBy,
        lastLoggedMonth: currentMonthKey(),
      };
      await updateMeta(
        (m) => ({ ...m, recurringBills: [newRec, ...m.recurringBills] }),
        [newExpense]
      );
    } else {
      await saveGroupToDb({
        ...group,
        expenses: [newExpense, ...group.expenses],
      });
    }

    setTitle('');
    setAmount('');
    setCustomSplits({});
    setSaveAsRecurring(false);
  };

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

  // --- SHOPPING LIST HANDLERS ---
  const handleAddShoppingItem = async (e) => {
    e.preventDefault();
    const trimmed = shopItemInput.trim();
    if (!trimmed) return;
    const item = {
      id: Date.now(),
      name: trimmed,
      addedBy: currentUser,
      done: false,
    };
    await updateMeta((m) => ({
      ...m,
      shoppingList: [item, ...m.shoppingList],
    }));
    setShopItemInput('');
  };

  const handleToggleShopItem = async (id) => {
    await updateMeta((m) => ({
      ...m,
      shoppingList: m.shoppingList.map((item) =>
        item.id === id ? { ...item, done: !item.done } : item
      ),
    }));
  };

  const handleRemoveShopItem = async (id) => {
    await updateMeta((m) => ({
      ...m,
      shoppingList: m.shoppingList.filter((item) => item.id !== id),
    }));
  };

  const handleConfirmBuyItem = async (e) => {
    e.preventDefault();
    const price = parseFloat(buyPrice);
    if (!buyingItem || isNaN(price) || price <= 0) return;

    const newExpense = {
      id: Date.now(),
      type: 'expense',
      splitMode: 'equal',
      category: 'Household',
      title: buyingItem.name,
      amount: price,
      paidBy: currentUser,
      addedBy: currentUser,
      createdAt: formatNow(),
    };

    await updateMeta(
      (m) => ({
        ...m,
        shoppingList: m.shoppingList.filter((it) => it.id !== buyingItem.id),
      }),
      [newExpense]
    );
    setBuyingItem(null);
    setBuyPrice('');
  };

  // --- RECURRING BILLS HANDLERS ---
  const handleAddRecurring = async (e) => {
    e.preventDefault();
    const val = parseFloat(recAmount);
    if (!recTitle.trim() || isNaN(val) || val <= 0 || !recPaidBy) return;
    const bill = {
      id: Date.now(),
      title: recTitle.trim(),
      amount: val,
      category: recCategory,
      paidBy: recPaidBy,
      lastLoggedMonth: '',
    };
    await updateMeta((m) => ({
      ...m,
      recurringBills: [bill, ...m.recurringBills],
    }));
    setRecTitle('');
    setRecAmount('');
  };

  const handleLogRecurringNow = async (bill) => {
    const newExpense = {
      id: Date.now(),
      type: 'expense',
      splitMode: 'equal',
      category: bill.category || 'Bills',
      title: `${bill.title} (${currentMonthKey()})`,
      amount: bill.amount,
      paidBy: bill.paidBy,
      addedBy: currentUser,
      createdAt: formatNow(),
    };

    await updateMeta(
      (m) => ({
        ...m,
        recurringBills: m.recurringBills.map((b) =>
          b.id === bill.id ? { ...b, lastLoggedMonth: currentMonthKey() } : b
        ),
      }),
      [newExpense]
    );
  };

  const handleDeleteRecurring = async (id) => {
    await updateMeta((m) => ({
      ...m,
      recurringBills: m.recurringBills.filter((b) => b.id !== id),
    }));
  };

  // --- MEMBERS & IBAN HANDLERS ---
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

  const handleSaveMyIban = async (e) => {
    e.preventDefault();
    const cleaned = ibanInput.replace(/\s+/g, '').toUpperCase();
    await updateMeta((m) => ({
      ...m,
      ibans: { ...m.ibans, [currentUser]: cleaned },
    }));
    triggerCopyFeedback('iban_saved');
  };

  const triggerCopyFeedback = (key) => {
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  const copyText = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      triggerCopyFeedback(key);
    } catch {
      prompt('Copy:', text);
    }
  };

  const handleExportCsv = () => {
    const rows = [
      ['Date', 'Type', 'Title', 'Category', 'Paid By', 'Split Mode', 'Amount (EUR)'],
      ...group.expenses
        .filter((e) => e.type !== 'meta')
        .map((e) => [
          `"${e.createdAt || ''}"`,
          e.type || 'expense',
          `"${(e.title || '').replace(/"/g, '""')}"`,
          e.category || '',
          `"${e.paidBy || ''}"`,
          e.type === 'settlement' ? `to ${e.paidTo}` : e.splitMode || 'equal',
          e.amount.toFixed(2),
        ]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${group.roomCode}-expenses.csv`;
    a.click();
    URL.revokeObjectURL(url);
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

  // SCREEN 1: Create Group
  if (!group) {
    return (
      <div style={styles.container}>
        <header style={styles.header}>
          <h1 style={styles.title}>SplitMate</h1>
          <p style={styles.subtitle}>Zero-login shared flat expenses, shopping & bills</p>
        </header>

        {errorMsg && <div style={styles.errorBanner}>{errorMsg}</div>}

        <section style={styles.card}>
          <h2 style={styles.sectionTitle}>1. Flat / Group Name</h2>
          <input
            style={styles.inputFull}
            placeholder="e.g. WG Hagenberg, Linz Flat..."
            value={setupGroupName}
            onChange={(e) => setSetupGroupName(e.target.value)}
          />

          <h2 style={{ ...styles.sectionTitle, marginTop: '16px' }}>
            2. Add Flatmates ({setupMembers.length} added)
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

  // SCREEN 2: "Who are you?" Gate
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

  // SCREEN 3: Main Flat Hub
  const ledgerEntries = group.expenses.filter((e) => e.type !== 'meta');
  const realExpenses = ledgerEntries.filter((e) => e.type !== 'settlement');
  const settlementsLog = ledgerEntries.filter((e) => e.type === 'settlement');
  const totalSpent = realExpenses.reduce((sum, e) => sum + e.amount, 0);

  // Net balance calculation across all 4 split modes + partial/full settlements
  const netMap = Object.fromEntries(group.members.map((m) => [m, 0]));
  const paidTotalMap = Object.fromEntries(group.members.map((m) => [m, 0]));
  const shareTotalMap = Object.fromEntries(group.members.map((m) => [m, 0]));

  for (const exp of realExpenses) {
    paidTotalMap[exp.paidBy] = (paidTotalMap[exp.paidBy] || 0) + exp.amount;
    netMap[exp.paidBy] = (netMap[exp.paidBy] || 0) + exp.amount;

    if (exp.splitMode === 'direct' && exp.owedBy) {
      netMap[exp.owedBy] = (netMap[exp.owedBy] || 0) - exp.amount;
      shareTotalMap[exp.owedBy] = (shareTotalMap[exp.owedBy] || 0) + exp.amount;
    } else if (exp.splitMode === 'selected' && Array.isArray(exp.participants) && exp.participants.length > 0) {
      const share = exp.amount / exp.participants.length;
      for (const m of exp.participants) {
        netMap[m] = (netMap[m] || 0) - share;
        shareTotalMap[m] = (shareTotalMap[m] || 0) + share;
      }
    } else if (exp.splitMode === 'custom' && exp.customSplits) {
      for (const [m, owed] of Object.entries(exp.customSplits)) {
        netMap[m] = (netMap[m] || 0) - owed;
        shareTotalMap[m] = (shareTotalMap[m] || 0) + owed;
      }
    } else if (group.members.length > 0) {
      const share = exp.amount / group.members.length;
      for (const m of group.members) {
        netMap[m] = (netMap[m] || 0) - share;
        shareTotalMap[m] = (shareTotalMap[m] || 0) + share;
      }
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
  const openShopCount = metaRecord.shoppingList.filter((i) => !i.done).length;
  const dueRecurringCount = metaRecord.recurringBills.filter(
    (b) => b.lastLoggedMonth !== currentMonthKey()
  ).length;

  const filteredHistory = ledgerEntries.filter((exp) => {
    if (!historyFilter.trim()) return true;
    const q = historyFilter.toLowerCase();
    return (
      (exp.title || '').toLowerCase().includes(q) ||
      (exp.paidBy || '').toLowerCase().includes(q) ||
      (exp.category || '').toLowerCase().includes(q)
    );
  });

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
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button
            onClick={() =>
              copyText(
                `${window.location.origin}${window.location.pathname}?room=${group.roomCode}`,
                'room_link'
              )
            }
            style={styles.shareBtn}
            type="button"
          >
            {copiedKey === 'room_link' ? '✓ Room Link Copied' : 'Share Room Link'}
          </button>
          <button
            onClick={() => fetchGroup(group.roomCode)}
            style={styles.shareBtn}
            type="button"
          >
            ↻ Sync
          </button>
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav style={styles.tabBar}>
        <button
          type="button"
          onClick={() => setActiveTab('expenses')}
          style={{
            ...styles.tabBtn,
            ...(activeTab === 'expenses' ? styles.tabBtnActive : {}),
          }}
        >
          Expenses
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('shopping')}
          style={{
            ...styles.tabBtn,
            ...(activeTab === 'shopping' ? styles.tabBtnActive : {}),
          }}
        >
          Shopping {openShopCount > 0 ? `(${openShopCount})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('recurring')}
          style={{
            ...styles.tabBtn,
            ...(activeTab === 'recurring' ? styles.tabBtnActive : {}),
          }}
        >
          Monthly {dueRecurringCount > 0 ? `(${dueRecurringCount})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('members')}
          style={{
            ...styles.tabBtn,
            ...(activeTab === 'members' ? styles.tabBtnActive : {}),
          }}
        >
          Flat ({group.members.length})
        </button>
      </nav>

      {errorMsg && <div style={styles.errorBanner}>{errorMsg}</div>}

      {/* TAB 1: EXPENSES & SETTLEMENTS */}
      {activeTab === 'expenses' && (
        <>
          <section style={styles.card}>
            <h2 style={styles.sectionTitle}>Log Expense</h2>
            <form onSubmit={handleAddExpense} style={styles.colForm}>
              <div style={styles.rowForm}>
                <input
                  style={{ ...styles.input, flex: 2 }}
                  placeholder="What was it? (e.g. Hofer groceries)"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <select
                  style={{ ...styles.input, flex: 1 }}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              <div style={styles.rowForm}>
                <input
                  style={styles.input}
                  type="number"
                  step="0.01"
                  placeholder="Total (€)"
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

              {/* 4 Split Modes */}
              <div style={styles.modeGrid}>
                {[
                  { id: 'equal', label: 'Split Equally' },
                  { id: 'selected', label: 'Selected People' },
                  { id: 'direct', label: 'Full For 1 Person' },
                  { id: 'custom', label: 'Custom Amounts' },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setSplitMode(mode.id)}
                    style={{
                      ...styles.modeBtn,
                      background: splitMode === mode.id ? '#eff6ff' : '#f8fafc',
                      borderColor: splitMode === mode.id ? '#2563eb' : '#cbd5e1',
                      color: splitMode === mode.id ? '#1d4ed8' : '#475569',
                    }}
                  >
                    {mode.label}
                  </button>
                ))}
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

              {splitMode === 'selected' && (
                <div style={styles.tagRow}>
                  {group.members.map((m) => {
                    const active = selectedMembers.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => toggleMemberSelection(m)}
                        style={{
                          ...styles.chipBtn,
                          background: active ? '#2563eb' : '#f1f5f9',
                          color: active ? '#ffffff' : '#334155',
                        }}
                      >
                        {active ? '✓ ' : '+ '}
                        {m}
                      </button>
                    );
                  })}
                </div>
              )}

              {splitMode === 'custom' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {group.members.map((m) => (
                    <div key={m} style={styles.customSplitRow}>
                      <span style={{ fontSize: '0.9rem' }}>{m}</span>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={customSplits[m] || ''}
                        onChange={(e) =>
                          setCustomSplits((prev) => ({ ...prev, [m]: e.target.value }))
                        }
                        style={styles.partialInput}
                      />
                    </div>
                  ))}
                </div>
              )}

              <label style={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={saveAsRecurring}
                  onChange={(e) => setSaveAsRecurring(e.target.checked)}
                />
                Save as a recurring monthly bill
              </label>

              <button style={styles.primaryBtn} type="submit">+ Add Expense</button>
            </form>
          </section>

          {/* Settlements with Partial Pay + IBAN Copy */}
          <section style={styles.card}>
            <h2 style={styles.sectionTitle}>Who Owes Whom</h2>
            {settlements.length === 0 ? (
              <p style={styles.muted}>Everyone is settled up!</p>
            ) : (
              settlements.map((s, idx) => {
                const key = `${s.from}->${s.to}`;
                const inputVal = partialAmounts[key] ?? s.amount;
                const recipientIban = metaRecord.ibans[s.to];
                return (
                  <div key={idx} style={styles.settlementBlock}>
                    <div style={styles.settlementRow}>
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
                    {recipientIban && (
                      <div style={styles.ibanHint}>
                        <span>{s.to}'s IBAN: {recipientIban}</span>
                        <button
                          type="button"
                          onClick={() => copyText(recipientIban, `iban_${s.to}`)}
                          style={styles.linkBtn}
                        >
                          {copiedKey === `iban_${s.to}` ? 'Copied!' : 'Copy IBAN'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </section>

          {/* History + Search + CSV Export */}
          <section style={styles.card}>
            <div style={styles.sectionHeaderRow}>
              <h2 style={{ ...styles.sectionTitle, margin: 0 }}>
                History ({filteredHistory.length})
              </h2>
              {ledgerEntries.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  style={styles.linkBtn}
                >
                  ↓ Export CSV
                </button>
              )}
            </div>

            {ledgerEntries.length > 2 && (
              <input
                style={{ ...styles.inputFull, marginBottom: '10px', padding: '7px 10px' }}
                placeholder="Filter by item, person, or category..."
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value)}
              />
            )}

            {filteredHistory.length === 0 ? (
              <p style={styles.muted}>No matching entries yet.</p>
            ) : (
              filteredHistory.map((exp) => {
                const isSettlement = exp.type === 'settlement';
                const isDirect = !isSettlement && exp.splitMode === 'direct' && exp.owedBy;
                const isSelected = !isSettlement && exp.splitMode === 'selected' && exp.participants;
                const isCustom = !isSettlement && exp.splitMode === 'custom';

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
                        {!isSettlement && exp.category && (
                          <span style={styles.catPill}>{exp.category}</span>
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
                          ? `Paid by ${exp.paidBy} for ${exp.owedBy}`
                          : isSelected
                          ? `Paid by ${exp.paidBy} · Split with ${exp.participants.join(', ')}`
                          : isCustom
                          ? `Paid by ${exp.paidBy} · Custom amounts`
                          : `Paid by ${exp.paidBy} · Split equally`}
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
        </>
      )}

      {/* TAB 2: SHARED SHOPPING LIST */}
      {activeTab === 'shopping' && (
        <section style={styles.card}>
          <h2 style={styles.sectionTitle}>Needed for the Flat</h2>
          <form onSubmit={handleAddShoppingItem} style={{ ...styles.rowForm, marginBottom: '12px' }}>
            <input
              style={styles.input}
              placeholder="e.g. Toilet paper, Coffee, Dish soap..."
              value={shopItemInput}
              onChange={(e) => setShopItemInput(e.target.value)}
            />
            <button style={styles.primaryBtn} type="submit">Add</button>
          </form>

          {buyingItem && (
            <form onSubmit={handleConfirmBuyItem} style={styles.buyBanner}>
              <div style={{ fontWeight: 600, marginBottom: '6px' }}>
                Log "{buyingItem.name}" as paid by {currentUser}:
              </div>
              <div style={styles.rowForm}>
                <input
                  style={styles.input}
                  type="number"
                  step="0.01"
                  placeholder="Price (€)"
                  value={buyPrice}
                  onChange={(e) => setBuyPrice(e.target.value)}
                  autoFocus
                />
                <button style={styles.primaryBtn} type="submit">Save Expense</button>
                <button
                  type="button"
                  onClick={() => setBuyingItem(null)}
                  style={styles.secondaryBtn}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {metaRecord.shoppingList.length === 0 ? (
            <p style={styles.muted}>Shopping list is empty—nothing needed right now.</p>
          ) : (
            metaRecord.shoppingList.map((item) => (
              <div key={item.id} style={styles.expenseRow}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() => handleToggleShopItem(item.id)}
                  />
                  <div>
                    <div
                      style={{
                        fontWeight: 600,
                        textDecoration: item.done ? 'line-through' : 'none',
                        color: item.done ? '#94a3b8' : '#0f172a',
                      }}
                    >
                      {item.name}
                    </div>
                    <div style={styles.timestamp}>Added by {item.addedBy}</div>
                  </div>
                </label>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setBuyingItem(item);
                      setBuyPrice('');
                    }}
                    style={styles.settleBtn}
                  >
                    Bought → €
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveShopItem(item.id)}
                    style={styles.deleteBtn}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {/* TAB 3: RECURRING MONTHLY BILLS */}
      {activeTab === 'recurring' && (
        <section style={styles.card}>
          <h2 style={styles.sectionTitle}>Recurring Monthly Bills</h2>
          <p style={{ ...styles.muted, marginBottom: '12px' }}>
            Save rent, Wi-Fi, or electricity once and log them in one tap each month.
          </p>

          <form onSubmit={handleAddRecurring} style={{ ...styles.colForm, marginBottom: '16px' }}>
            <div style={styles.rowForm}>
              <input
                style={{ ...styles.input, flex: 2 }}
                placeholder="Bill name (e.g. Internet, Rent)"
                value={recTitle}
                onChange={(e) => setRecTitle(e.target.value)}
              />
              <input
                style={{ ...styles.input, flex: 1 }}
                type="number"
                step="0.01"
                placeholder="Amount (€)"
                value={recAmount}
                onChange={(e) => setRecAmount(e.target.value)}
              />
            </div>
            <div style={styles.rowForm}>
              <select
                style={styles.input}
                value={recCategory}
                onChange={(e) => setRecCategory(e.target.value)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                style={styles.input}
                value={recPaidBy}
                onChange={(e) => setRecPaidBy(e.target.value)}
              >
                {group.members.map((m) => (
                  <option key={m} value={m}>Paid by {m}</option>
                ))}
              </select>
            </div>
            <button style={styles.secondaryBtn} type="submit">+ Save Monthly Bill</button>
          </form>

          {metaRecord.recurringBills.length === 0 ? (
            <p style={styles.muted}>No recurring bills saved yet.</p>
          ) : (
            metaRecord.recurringBills.map((bill) => {
              const loggedThisMonth = bill.lastLoggedMonth === currentMonthKey();
              return (
                <div key={bill.id} style={styles.expenseRow}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      <span style={styles.catPill}>{bill.category}</span>
                      {bill.title}
                    </div>
                    <div style={styles.muted}>
                      €{bill.amount.toFixed(2)} · Paid by {bill.paidBy}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => handleLogRecurringNow(bill)}
                      style={{
                        ...styles.settleBtn,
                        background: loggedThisMonth ? '#f0fdf4' : '#eff6ff',
                        borderColor: loggedThisMonth ? '#16a34a' : '#2563eb',
                        color: loggedThisMonth ? '#166534' : '#1d4ed8',
                      }}
                    >
                      {loggedThisMonth ? '✓ Logged (Log Again)' : `Log ${currentMonthKey()}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteRecurring(bill.id)}
                      style={styles.deleteBtn}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </section>
      )}

      {/* TAB 4: FLAT SUMMARY, IBAN & MEMBERS */}
      {activeTab === 'members' && (
        <>
          <section style={styles.card}>
            <h2 style={styles.sectionTitle}>Member Spending Breakdown</h2>
            {group.members.map((m) => {
              const paid = paidTotalMap[m] || 0;
              const share = shareTotalMap[m] || 0;
              const net = netMap[m] || 0;
              return (
                <div key={m} style={styles.expenseRow}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {m === currentUser ? `${m} (You)` : m}
                    </div>
                    <div style={styles.muted}>
                      Paid €{paid.toFixed(2)} · Share €{share.toFixed(2)}
                    </div>
                  </div>
                  <strong style={{ color: net >= 0 ? '#166534' : '#b91c1c' }}>
                    {net >= 0 ? `+€${net.toFixed(2)}` : `-€${Math.abs(net).toFixed(2)}`}
                  </strong>
                </div>
              );
            })}
          </section>

          <section style={styles.card}>
            <h2 style={styles.sectionTitle}>Your IBAN for Quick Paybacks</h2>
            <form onSubmit={handleSaveMyIban} style={styles.rowForm}>
              <input
                style={styles.input}
                placeholder="AT61 1904 3002 3457 3201"
                value={ibanInput}
                onChange={(e) => setIbanInput(e.target.value)}
              />
              <button style={styles.secondaryBtn} type="submit">
                {copiedKey === 'iban_saved' ? '✓ Saved' : 'Save'}
              </button>
            </form>
          </section>

          <section style={styles.card}>
            <h2 style={styles.sectionTitle}>Flatmates ({group.members.length})</h2>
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
        </>
      )}
    </div>
  );
}

const styles = {
  container: {
    maxWidth: '480px',
    margin: '0 auto',
    padding: '16px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    color: '#1e293b',
  },
  header: { textAlign: 'center', marginBottom: '14px' },
  topBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '10px',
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
    padding: '7px 14px',
    borderRadius: '999px',
    border: '1px solid #cbd5e1',
    background: '#f8fafc',
    color: '#0f172a',
    fontWeight: 600,
    fontSize: '0.82rem',
    cursor: 'pointer',
  },
  tabBar: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 1fr)',
    gap: '6px',
    marginBottom: '14px',
    background: '#f1f5f9',
    padding: '4px',
    borderRadius: '10px',
  },
  tabBtn: {
    padding: '8px 4px',
    borderRadius: '8px',
    border: 'none',
    background: 'transparent',
    color: '#475569',
    fontWeight: 600,
    fontSize: '0.8rem',
    cursor: 'pointer',
  },
  tabBtnActive: {
    background: '#ffffff',
    color: '#0f172a',
    boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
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
  buyBanner: {
    background: '#eff6ff',
    border: '1px solid #bfdbfe',
    padding: '10px',
    borderRadius: '8px',
    marginBottom: '12px',
  },
  card: {
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    padding: '16px',
    marginBottom: '14px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
  },
  sectionHeaderRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '12px',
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
  chipBtn: {
    padding: '6px 12px',
    borderRadius: '999px',
    border: 'none',
    fontSize: '0.82rem',
    fontWeight: 600,
    cursor: 'pointer',
  },
  rowForm: { display: 'flex', gap: '8px' },
  colForm: { display: 'flex', flexDirection: 'column', gap: '8px' },
  input: {
    flex: 1,
    minWidth: 0,
    padding: '10px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.92rem',
  },
  inputFull: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.92rem',
  },
  modeGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '6px',
  },
  modeBtn: {
    padding: '8px 8px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontWeight: 600,
    fontSize: '0.8rem',
    cursor: 'pointer',
  },
  customSplitRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '4px 8px',
    background: '#f8fafc',
    borderRadius: '6px',
  },
  checkboxLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '0.84rem',
    color: '#475569',
    cursor: 'pointer',
  },
  primaryBtn: {
    padding: '11px 14px',
    borderRadius: '8px',
    border: 'none',
    background: '#2563eb',
    color: '#fff',
    fontWeight: 600,
    fontSize: '0.95rem',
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
  settlementBlock: {
    padding: '8px 0',
    borderBottom: '1px solid #f1f5f9',
  },
  settlementRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '8px',
  },
  ibanHint: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: '0.78rem',
    color: '#64748b',
    marginTop: '4px',
    background: '#f8fafc',
    padding: '4px 8px',
    borderRadius: '6px',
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
  catPill: {
    display: 'inline-block',
    background: '#e0e7ff',
    color: '#3730a3',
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
    padding: '10px 0',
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