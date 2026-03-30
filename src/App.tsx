/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { 
  PlusCircle, 
  Search, 
  Download, 
  Trash2, 
  LogOut, 
  TrendingUp, 
  TrendingDown, 
  Wallet,
  Calendar as CalendarIcon,
  Filter,
  ChevronDown,
  AlertCircle,
  FileSpreadsheet,
  Check,
  X
} from 'lucide-react';
import { 
  collection, 
  addDoc, 
  query, 
  where, 
  onSnapshot, 
  deleteDoc, 
  doc, 
  orderBy,
  serverTimestamp,
  Timestamp
} from 'firebase/firestore';
import { onAuthStateChanged, User } from 'firebase/auth';
import { db, auth, signIn, logOut } from './firebase';
import { format } from 'date-fns';
import { ar } from 'date-fns/locale';
import * as XLSX from 'xlsx';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// --- Types ---
interface Transaction {
  id: string;
  date: string;
  invoice_serial: string;
  debit: number;
  credit: number;
  transaction_type: string;
  expense_type?: string;
  total_invoice_amount?: number;
  payment_method: string[];
  payment_details?: { [key: string]: number };
  notes: string;
  created_at: Timestamp;
  uid: string;
}

const TRANSACTION_TYPES = ["يافت", "حجز", "قطع", "فضة", "الماظ", "شراء كسر", "مصروف", "رصيد افتتاحي", "أخرى"];
const PAYMENT_METHODS = ["نقدي", "بنك", "فودافون كاش", "أمانات"];

// --- Components ---

const Card = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cn("bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden", className)}>
    {children}
  </div>
);

const Input = ({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <div className="flex flex-col gap-1.5 w-full">
    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{label}</label>
    <input 
      {...props} 
      className="px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all text-right text-sm" 
    />
  </div>
);

const Select = ({ label, options, ...props }: { label: string; options: string[] } & React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <div className="flex flex-col gap-1.5 w-full">
    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">{label}</label>
    <select 
      {...props} 
      className="px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all text-right bg-white appearance-none text-sm"
    >
      <option value="">اختر...</option>
      {options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
    </select>
  </div>
);

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [isAdding, setIsAdding] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [showReport, setShowReport] = useState(false);
  
  // Form State
  const [formData, setFormData] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    invoice_serial: '',
    direction: 'incoming' as 'incoming' | 'outgoing',
    transaction_type: '',
    expense_type: '',
    total_invoice_amount: 0,
    payment_method: [] as string[],
    payment_details: {} as { [key: string]: number },
    notes: ''
  });

  // Filter State
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterPaymentMethod, setFilterPaymentMethod] = useState('');
  const [filterDirection, setFilterDirection] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;

    const q = query(
      collection(db, 'transactions'),
      where('uid', '==', user.uid),
      orderBy('date', 'desc'),
      orderBy('created_at', 'desc')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const docs = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Transaction[];
      setTransactions(docs);
    }, (error) => {
      console.error("Firestore Error:", error);
    });

    return () => unsubscribe();
  }, [user]);

  const handleAddTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    if (!formData.date || !formData.transaction_type || formData.payment_method.length === 0) {
      alert("يرجى ملء جميع الحقول المطلوبة (التاريخ، نوع العملية، وسيلة الدفع)");
      return;
    }

    const totalPayments = (Object.values(formData.payment_details) as number[]).reduce((a, b) => a + b, 0);
    
    if (formData.total_invoice_amount > 0 && totalPayments !== formData.total_invoice_amount) {
      alert(`المبلغ المسدد (${totalPayments}) لا يطابق إجمالي الفاتورة (${formData.total_invoice_amount})`);
      return;
    }

    if (totalPayments <= 0) {
      alert("يرجى إدخال مبالغ في وسائل الدفع");
      return;
    }

    if (formData.transaction_type === 'مصروف' && !formData.expense_type) {
      alert("يرجى تحديد نوع المصروف");
      return;
    }

    try {
      setIsAdding(true);
      const debit = formData.direction === 'outgoing' ? totalPayments : 0;
      const credit = formData.direction === 'incoming' ? totalPayments : 0;

      await addDoc(collection(db, 'transactions'), {
        date: formData.date,
        invoice_serial: formData.invoice_serial,
        transaction_type: formData.transaction_type,
        expense_type: formData.expense_type,
        total_invoice_amount: Number(formData.total_invoice_amount),
        payment_method: formData.payment_method,
        payment_details: formData.payment_details,
        notes: formData.notes,
        debit,
        credit,
        uid: user.uid,
        created_at: serverTimestamp()
      });
      
      // Reset form
      setFormData({
        date: format(new Date(), 'yyyy-MM-dd'),
        invoice_serial: '',
        direction: 'incoming',
        transaction_type: '',
        expense_type: '',
        total_invoice_amount: 0,
        payment_method: [],
        payment_details: {},
        notes: ''
      });
      alert("تمت الإضافة بنجاح");
    } catch (error) {
      console.error("Error adding transaction:", error);
      alert("حدث خطأ أثناء الإضافة");
    } finally {
      setIsAdding(false);
    }
  };

  const togglePaymentMethod = (method: string) => {
    setFormData(prev => {
      const isSelected = prev.payment_method.includes(method);
      const methods = isSelected
        ? prev.payment_method.filter(m => m !== method)
        : [...prev.payment_method, method];
      
      const details = { ...prev.payment_details };
      if (isSelected) {
        delete details[method];
      } else {
        details[method] = 0;
      }

      return { ...prev, payment_method: methods, payment_details: details };
    });
  };

  const handlePaymentAmountChange = (method: string, amount: number) => {
    setFormData(prev => ({
      ...prev,
      payment_details: {
        ...prev.payment_details,
        [method]: amount
      }
    }));
  };

  const handleDelete = (id: string) => {
    setDeleteId(id);
  };

  const confirmDelete = async () => {
    if (!deleteId) return;
    try {
      setIsDeleting(true);
      await deleteDoc(doc(db, 'transactions', deleteId));
      setDeleteId(null);
    } catch (error) {
      console.error("Error deleting:", error);
    } finally {
      setIsDeleting(false);
    }
  };

  const getPaymentMethods = (t: Transaction) => {
    const pm = t.payment_method;
    if (Array.isArray(pm)) {
      if (t.payment_details && Object.keys(t.payment_details).length > 0) {
        return Object.entries(t.payment_details).map(([method, amount]) => `${method} (${amount})`);
      }
      return pm;
    }
    if (typeof pm === 'string' && pm) return [pm];
    return [];
  };

  const exportToExcel = () => {
    const dataToExport = filteredTransactions.map(t => ({
      'التاريخ': t.date,
      'رقم الفاتورة': t.invoice_serial || '---',
      'إجمالي الفاتورة': t.total_invoice_amount || 0,
      'المبلغ المدفوع': t.credit > 0 ? t.credit : t.debit,
      'المبلغ المستحق (المتبقي)': (t.total_invoice_amount || 0) - (t.credit > 0 ? t.credit : t.debit),
      'نوع العملية': t.transaction_type,
      'نوع المصروف': t.expense_type || '',
      'وسيلة الدفع': getPaymentMethods(t).join(', '),
      'صادر': t.debit,
      'وارد': t.credit,
      'ملاحظات': t.notes
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Transactions");
    XLSX.writeFile(wb, `Safe_Transactions_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  const filteredTransactions = useMemo(() => {
    return transactions.filter(t => {
      const matchesSearch = 
        t.invoice_serial.toLowerCase().includes(searchTerm.toLowerCase()) ||
        t.notes.toLowerCase().includes(searchTerm.toLowerCase()) ||
        t.transaction_type.toLowerCase().includes(searchTerm.toLowerCase());
      
      const matchesType = !filterType || t.transaction_type === filterType;
      const matchesDateFrom = !filterDateFrom || t.date >= filterDateFrom;
      const matchesDateTo = !filterDateTo || t.date <= filterDateTo;
      
      const matchesPaymentMethod = !filterPaymentMethod || 
        (Array.isArray(t.payment_method) ? t.payment_method.includes(filterPaymentMethod) : t.payment_method === filterPaymentMethod);
      
      const matchesDirection = !filterDirection || 
        (filterDirection === 'وارد' ? t.credit > 0 : t.debit > 0);

      return matchesSearch && matchesType && matchesDateFrom && matchesDateTo && matchesPaymentMethod && matchesDirection;
    });
  }, [transactions, searchTerm, filterType, filterDateFrom, filterDateTo, filterPaymentMethod, filterDirection]);

  const totals = useMemo(() => {
    let cashBalance = 0;
    let totalCredit = 0;
    let totalDebit = 0;
    let totalRemaining = 0;
    let openingBalance = 0;
    const externalBalances: Record<string, number> = {};

    filteredTransactions.forEach(t => {
      if (t.transaction_type === 'رصيد افتتاحي') {
        openingBalance += (t.credit - t.debit);
      } else {
        totalCredit += t.credit;
        totalDebit += t.debit;
      }
      
      const paid = t.credit > 0 ? t.credit : t.debit;
      if (t.transaction_type !== 'رصيد افتتاحي' && t.total_invoice_amount && t.total_invoice_amount > paid) {
        totalRemaining += (t.total_invoice_amount - paid);
      }

      const isIncoming = t.credit > 0;
      
      if (t.payment_details && Object.keys(t.payment_details).length > 0) {
        Object.entries(t.payment_details).forEach(([method, amount]) => {
          const val = isIncoming ? Number(amount) : -Number(amount);
          if (method === 'نقدي') {
            cashBalance += val;
          } else {
            externalBalances[method] = (externalBalances[method] || 0) + val;
          }
        });
      } else {
        const rawMethods = t.payment_method;
        const methods = Array.isArray(rawMethods) ? rawMethods : (rawMethods ? [rawMethods] : []);
        const totalAmount = isIncoming ? t.credit : -t.debit;
        const splitAmount = totalAmount / (methods.length || 1);
        
        methods.forEach(method => {
          if (method === 'نقدي') {
            cashBalance += splitAmount;
          } else {
            externalBalances[method] = (externalBalances[method] || 0) + splitAmount;
          }
        });
      }
    });

    return { 
      cashBalance, 
      externalBalances, 
      credit: totalCredit, 
      debit: totalDebit, 
      balance: totalCredit - totalDebit,
      totalRemaining,
      openingBalance
    };
  }, [filteredTransactions]);

  const dailyReportData = useMemo(() => {
    const today = format(new Date(), 'yyyy-MM-dd');
    const todayTransactions = transactions.filter(t => t.date === today);

    const report = {
      expensesByType: {} as Record<string, number>,
      incomingByType: {} as Record<string, number>,
      openingBalance: 0,
      cashTotal: 0,
      externalAccounts: {} as Record<string, number>,
      count: todayTransactions.length
    };

    todayTransactions.forEach(t => {
      if (t.transaction_type === 'رصيد افتتاحي') {
        report.openingBalance += (t.credit - t.debit);
      }
      
      const isIncoming = t.credit > 0;
      const totalAmount = isIncoming ? t.credit : -t.debit;

      if (t.transaction_type === 'مصروف' && t.expense_type) {
        report.expensesByType[t.expense_type] = (report.expensesByType[t.expense_type] || 0) + t.debit;
      }
      if (isIncoming) {
        report.incomingByType[t.transaction_type] = (report.incomingByType[t.transaction_type] || 0) + t.credit;
      }
      
      // Use payment_details if available, otherwise fallback to payment_method array
      if (t.payment_details && Object.keys(t.payment_details).length > 0) {
        Object.entries(t.payment_details).forEach(([method, splitAmount]) => {
          const actualSplitAmount = isIncoming ? Number(splitAmount) : -Number(splitAmount);
          
          if (method === 'نقدي') {
            report.cashTotal += actualSplitAmount;
          } else {
            const normalizedMethod = (method === 'تحويل بنكي' || method === 'فوري') ? 'أمانات' : method;
            report.externalAccounts[normalizedMethod] = (report.externalAccounts[normalizedMethod] || 0) + actualSplitAmount;
          }
        });
      } else {
        const methods = getPaymentMethods(t);
        methods.forEach(methodName => {
          const cleanMethodName = methodName.split(' (')[0];
          const splitAmount = totalAmount / (methods.length || 1);
          
          if (cleanMethodName === 'نقدي') {
            report.cashTotal += splitAmount;
          } else {
            const normalizedMethod = (cleanMethodName === 'تحويل بنكي' || cleanMethodName === 'فوري') ? 'أمانات' : cleanMethodName;
            report.externalAccounts[normalizedMethod] = (report.externalAccounts[normalizedMethod] || 0) + splitAmount;
          }
        });
      }
    });

    return report;
  }, [transactions]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-amber-600"></div>
      </div>
    );
  }

  const exportDailyReportToExcel = () => {
    const reportData = [
      ['تقرير يومي - ' + format(new Date(), 'dd MMMM yyyy', { locale: ar })],
      [''],
      ['الرصيد الافتتاحي اليوم', dailyReportData.openingBalance],
      [''],
      ['إجمالي الوارد حسب النوع'],
      ['النوع', 'المبلغ'],
      ...Object.entries(dailyReportData.incomingByType),
      [''],
      ['تفاصيل المصروفات'],
      ['النوع', 'المبلغ'],
      ...Object.entries(dailyReportData.expensesByType),
      [''],
      ['نقدية الخزنة', dailyReportData.cashTotal],
      [''],
      ['الحسابات الخارجية'],
      ['الوسيلة', 'المبلغ'],
      ...Object.entries(dailyReportData.externalAccounts),
    ];

    const ws = XLSX.utils.aoa_to_sheet(reportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Daily Report");
    XLSX.writeFile(wb, `Daily_Report_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4" dir="rtl">
        <Card className="max-w-md w-full p-8 text-center">
          <div className="w-20 h-20 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <Wallet className="w-10 h-10 text-amber-600" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mb-2">إدارة خزنة محل الذهب</h1>
          <p className="text-slate-500 mb-8">يرجى تسجيل الدخول للوصول إلى نظام إدارة الخزنة</p>
          <button 
            onClick={signIn}
            className="w-full py-3 px-4 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold transition-colors flex items-center justify-center gap-2"
          >
            تسجيل الدخول بواسطة جوجل
          </button>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans pb-12" dir="rtl">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-600 rounded-lg flex items-center justify-center shadow-lg shadow-amber-600/20">
              <Wallet className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-xl font-bold">نظام إدارة الخزنة</h1>
          </div>
          
          <div className="flex items-center gap-4">
            <button 
              onClick={() => setShowReport(true)}
              className="flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 transition-colors"
            >
              <CalendarIcon className="w-4 h-4" />
              التقرير اليومي
            </button>
            <div className="text-left hidden sm:block">
              <p className="text-xs text-slate-500">مرحباً بك</p>
              <p className="text-sm font-semibold">{user.displayName}</p>
            </div>
            <button 
              onClick={logOut}
              className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all"
              title="تسجيل الخروج"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Horizontal Form Section */}
        <Card className="p-6 mb-8 border-t-4 border-t-amber-600">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2">
              <PlusCircle className="w-5 h-5 text-amber-600" />
              <h2 className="text-lg font-bold">إضافة عملية جديدة</h2>
            </div>
            <button 
              type="button"
              onClick={() => setFormData(prev => ({
                ...prev, 
                transaction_type: 'رصيد افتتاحي',
                direction: 'incoming',
                invoice_serial: '',
                expense_type: ''
              }))}
              className="text-xs font-bold text-amber-600 hover:bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200 transition-all flex items-center gap-2"
            >
              <Wallet className="w-3 h-3" />
              إدخال رصيد افتتاحي
            </button>
          </div>

          <form onSubmit={handleAddTransaction} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-6 gap-4 items-end">
              <Input 
                label="التاريخ" 
                type="date" 
                required
                value={formData.date}
                onChange={e => setFormData({...formData, date: e.target.value})}
              />
              
              {formData.transaction_type !== 'مصروف' && formData.transaction_type !== 'رصيد افتتاحي' && formData.transaction_type !== 'أخرى' && (
                <Input 
                  label="سريال الفاتورة" 
                  placeholder="رقم الفاتورة"
                  value={formData.invoice_serial}
                  onChange={e => setFormData({...formData, invoice_serial: e.target.value})}
                />
              )}

              <Select 
                label="نوع العملية" 
                options={TRANSACTION_TYPES}
                required
                value={formData.transaction_type}
                onChange={e => {
                  const val = e.target.value;
                  setFormData(prev => ({
                    ...prev, 
                    transaction_type: val,
                    direction: val === 'مصروف' ? 'outgoing' : 'incoming',
                    expense_type: val === 'مصروف' ? prev.expense_type : '',
                    invoice_serial: (val === 'مصروف' || val === 'رصيد افتتاحي' || val === 'أخرى') ? '' : prev.invoice_serial,
                    total_invoice_amount: prev.total_invoice_amount
                  }));
                }}
              />

              <Input 
                label={formData.transaction_type === 'رصيد افتتاحي' ? "إجمالي الرصيد" : (formData.transaction_type === 'مصروف' || formData.transaction_type === 'أخرى') ? "إجمالي المبلغ" : "إجمالي الفاتورة"} 
                type="number"
                min="0"
                placeholder={formData.transaction_type === 'رصيد افتتاحي' ? "المبلغ الكلي" : (formData.transaction_type === 'مصروف' || formData.transaction_type === 'أخرى') ? "إجمالي المبلغ" : "إجمالي المبلغ"}
                value={formData.total_invoice_amount}
                onChange={e => setFormData({...formData, total_invoice_amount: Number(e.target.value)})}
              />

              <Select 
                label="نوع الحركة" 
                options={["وارد", "صادر"]}
                required
                value={formData.direction === 'incoming' ? 'وارد' : 'صادر'}
                onChange={e => setFormData({...formData, direction: e.target.value === 'وارد' ? 'incoming' : 'outgoing'})}
                disabled={formData.transaction_type !== 'رصيد افتتاحي'}
              />

              {formData.transaction_type === 'مصروف' && (
                <Input 
                  label="نوع المصروف" 
                  placeholder="مثال: إيجار، كهرباء..."
                  required
                  value={formData.expense_type}
                  onChange={e => setFormData({...formData, expense_type: e.target.value})}
                />
              )}

              <div className="flex flex-col gap-1.5 lg:col-span-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">ملاحظات</label>
                <input 
                  className="px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all text-right text-sm"
                  placeholder="تفاصيل إضافية..."
                  value={formData.notes}
                  onChange={e => setFormData({...formData, notes: e.target.value})}
                />
              </div>
            </div>

            <div className="flex flex-col gap-6 pt-4 border-t border-slate-100">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">وسيلة الدفع</label>
                  <div className="flex flex-wrap gap-4">
                    {PAYMENT_METHODS.map(method => (
                      <label key={method} className="flex items-center gap-2 cursor-pointer group">
                        <div 
                          onClick={() => togglePaymentMethod(method)}
                          className={cn(
                            "w-5 h-5 rounded border flex items-center justify-center transition-all",
                            formData.payment_method.includes(method) 
                              ? "bg-amber-600 border-amber-600 text-white" 
                              : "bg-white border-slate-300 group-hover:border-amber-400"
                          )}
                        >
                          {formData.payment_method.includes(method) && <Check className="w-3.5 h-3.5" />}
                        </div>
                        <span className="text-sm font-medium text-slate-700">{method}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">توزيع المبالغ</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {formData.payment_method.map(method => (
                      <div key={method} className="flex items-center gap-2 bg-slate-50 p-2 rounded-lg border border-slate-200">
                        <span className="text-[10px] font-bold text-slate-500 min-w-[70px]">{method}</span>
                        <input 
                          type="number"
                          min="0"
                          className="w-full bg-transparent text-left text-sm font-bold focus:outline-none"
                          placeholder="المبلغ"
                          value={formData.payment_details[method] || ''}
                          onChange={e => handlePaymentAmountChange(method, Math.max(0, Number(e.target.value)))}
                        />
                      </div>
                    ))}
                    {formData.payment_method.length === 0 && (
                      <p className="text-xs text-slate-400 italic py-2">اختر وسيلة دفع أولاً لتوزيع المبلغ...</p>
                    )}
                  </div>

                  {formData.total_invoice_amount > 0 && (
                    <div className={cn(
                      "mt-4 p-3 rounded-lg border flex items-center justify-between",
                      (Object.values(formData.payment_details) as number[]).reduce((a, b) => a + b, 0) === formData.total_invoice_amount
                        ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                        : "bg-amber-50 border-amber-200 text-amber-700"
                    )}>
                      <div className="flex items-center gap-2">
                        {(Object.values(formData.payment_details) as number[]).reduce((a, b) => a + b, 0) === formData.total_invoice_amount ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <AlertCircle className="w-4 h-4" />
                        )}
                        <span className="text-xs font-bold">
                          {(Object.values(formData.payment_details) as number[]).reduce((a, b) => a + b, 0) === formData.total_invoice_amount 
                            ? "المبلغ مطابق تماماً" 
                            : `المبلغ غير مطابق (المسدد: ${(Object.values(formData.payment_details) as number[]).reduce((a, b) => a + b, 0)})`}
                        </span>
                      </div>
                      <span className="text-[10px] font-medium">
                        المتبقي: {formData.total_invoice_amount - (Object.values(formData.payment_details) as number[]).reduce((a, b) => a + b, 0)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <button 
                type="submit"
                disabled={isAdding}
                className="md:mr-auto px-8 py-3 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white rounded-lg font-bold transition-all flex items-center justify-center gap-2 shadow-lg shadow-amber-600/20"
              >
                {isAdding ? "جاري الحفظ..." : "إضافة العملية"}
              </button>
            </div>
          </form>
        </Card>

        {/* Stats Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
          <Card className="p-4 border-r-4 border-r-slate-400">
            <div className="flex items-center justify-between mb-2">
              <div className="p-1.5 bg-slate-50 rounded-lg">
                <Wallet className="w-5 h-5 text-slate-600" />
              </div>
              <span className="text-[10px] font-medium text-slate-600 bg-slate-50 px-2 py-0.5 rounded-full">الرصيد الافتتاحي</span>
            </div>
            <p className="text-xl font-bold tabular-nums">{totals.openingBalance.toLocaleString()} <span className="text-xs font-normal text-slate-400">ج.م</span></p>
          </Card>

          <Card className="p-4 border-r-4 border-r-emerald-500">
            <div className="flex items-center justify-between mb-2">
              <div className="p-1.5 bg-emerald-50 rounded-lg">
                <TrendingUp className="w-5 h-5 text-emerald-600" />
              </div>
              <span className="text-[10px] font-medium text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full">إجمالي الوارد</span>
            </div>
            <p className="text-xl font-bold tabular-nums">{totals.credit.toLocaleString()} <span className="text-xs font-normal text-slate-400">ج.م</span></p>
          </Card>

          <Card className="p-4 border-r-4 border-r-red-500">
            <div className="flex items-center justify-between mb-2">
              <div className="p-1.5 bg-red-50 rounded-lg">
                <TrendingDown className="w-5 h-5 text-red-600" />
              </div>
              <span className="text-[10px] font-medium text-red-600 bg-red-50 px-2 py-0.5 rounded-full">إجمالي الصادر</span>
            </div>
            <p className="text-xl font-bold tabular-nums">{totals.debit.toLocaleString()} <span className="text-xs font-normal text-slate-400">ج.م</span></p>
          </Card>

          <Card className="p-4 border-r-4 border-r-amber-500">
            <div className="flex items-center justify-between mb-2">
              <div className="p-1.5 bg-amber-50 rounded-lg">
                <Wallet className="w-5 h-5 text-amber-600" />
              </div>
              <span className="text-[10px] font-medium text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full">نقدية الخزنة</span>
            </div>
            <p className={cn("text-xl font-bold tabular-nums", totals.cashBalance >= 0 ? "text-slate-900" : "text-red-600")}>
              {totals.cashBalance.toLocaleString()} <span className="text-xs font-normal text-slate-400">ج.م</span>
            </p>
          </Card>

          <Card className="p-4 border-r-4 border-r-blue-500">
            <div className="flex items-center justify-between mb-2">
              <div className="p-1.5 bg-blue-50 rounded-lg">
                <FileSpreadsheet className="w-5 h-5 text-blue-600" />
              </div>
              <span className="text-[10px] font-medium text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full">الحسابات الخارجية</span>
            </div>
            <div className="space-y-1 mt-1">
              {(Object.entries(totals.externalBalances) as [string, number][]).map(([method, balance]) => (
                <div key={method} className="flex justify-between items-center text-[10px]">
                  <span className="text-slate-500">{method}:</span>
                  <span className={cn("font-bold", balance >= 0 ? "text-slate-700" : "text-red-500")}>
                    {balance.toLocaleString()}
                  </span>
                </div>
              ))}
              {Object.keys(totals.externalBalances).length === 0 && (
                <p className="text-[10px] text-slate-400 italic">لا توجد أرصدة خارجية</p>
              )}
            </div>
          </Card>
        </div>

        {filterType && totals.totalRemaining > 0 && (
          <div className="mb-8">
            <Card className="p-6 border-r-4 border-r-amber-600 bg-amber-50/30">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-amber-100 rounded-lg">
                    <FileSpreadsheet className="w-6 h-6 text-amber-600" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-600">إجمالي المتبقي لـ {filterType}</h3>
                    <p className="text-2xl font-black text-amber-700 tabular-nums">
                      {totals.totalRemaining.toLocaleString()} <span className="text-sm font-normal">ج.م</span>
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-[10px] text-slate-500 uppercase font-bold">عدد الفواتير</p>
                  <p className="text-lg font-bold text-slate-700">{filteredTransactions.length}</p>
                </div>
              </div>
            </Card>
          </div>
        )}

        {/* Table Section */}
        <div className="space-y-6">
          {/* Filters */}
          <Card className="p-4">
            <div className="flex flex-col md:flex-row gap-4">
              <div className="relative flex-1">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input 
                  type="text" 
                  placeholder="بحث في الملاحظات أو السريال..."
                  className="w-full pr-10 pl-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 text-sm"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                />
              </div>
              
              <div className="flex gap-2">
                <select 
                  className="px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none bg-white"
                  value={filterType}
                  onChange={e => setFilterType(e.target.value)}
                >
                  <option value="">كل الأنواع</option>
                  {TRANSACTION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>

                <select 
                  className="px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none bg-white"
                  value={filterDirection}
                  onChange={e => setFilterDirection(e.target.value)}
                >
                  <option value="">كل الحركات</option>
                  <option value="وارد">وارد</option>
                  <option value="صادر">صادر</option>
                </select>

                <select 
                  className="px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none bg-white"
                  value={filterPaymentMethod}
                  onChange={e => setFilterPaymentMethod(e.target.value)}
                >
                  <option value="">كل وسائل الدفع</option>
                  {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>

                <button 
                  onClick={exportToExcel}
                  className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-medium transition-colors"
                >
                  <Download className="w-4 h-4" />
                  تصدير Excel
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 mt-4 pt-4 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500">من:</span>
                <input 
                  type="date" 
                  className="px-2 py-1 rounded border border-slate-200 text-xs"
                  value={filterDateFrom}
                  onChange={e => setFilterDateFrom(e.target.value)}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500">إلى:</span>
                <input 
                  type="date" 
                  className="px-2 py-1 rounded border border-slate-200 text-xs"
                  value={filterDateTo}
                  onChange={e => setFilterDateTo(e.target.value)}
                />
              </div>
              {(filterType || filterDateFrom || filterDateTo || searchTerm || filterPaymentMethod || filterDirection) && (
                <button 
                  onClick={() => {
                    setFilterType('');
                    setFilterDateFrom('');
                    setFilterDateTo('');
                    setSearchTerm('');
                    setFilterPaymentMethod('');
                    setFilterDirection('');
                  }}
                  className="text-xs text-amber-600 hover:underline"
                >
                  مسح الفلاتر
                </button>
              )}
            </div>
          </Card>

          {/* Table */}
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-right">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4 text-sm font-bold text-slate-600">التاريخ</th>
                    <th className="px-6 py-4 text-sm font-bold text-slate-600">النوع / السريال</th>
                    <th className="px-6 py-4 text-sm font-bold text-slate-600">وسيلة الدفع</th>
                    <th className="px-6 py-4 text-sm font-bold text-slate-600">المبلغ</th>
                    <th className="px-6 py-4 text-sm font-bold text-slate-600">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTransactions.length > 0 ? (
                    filteredTransactions.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50 transition-colors group">
                        <td className="px-6 py-4">
                          <p className="text-sm font-medium">{t.date}</p>
                          <p className="text-[10px] text-slate-400">
                            {t.created_at ? format(t.created_at.toDate(), 'HH:mm', { locale: ar }) : '--:--'}
                          </p>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex flex-col gap-1">
                            <span className="inline-block w-fit px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">
                              {t.transaction_type}
                            </span>
                            {t.expense_type && (
                              <span className="text-xs text-amber-600 font-medium">{t.expense_type}</span>
                            )}
                            {t.total_invoice_amount > (t.credit > 0 ? t.credit : t.debit) && (
                              <span className="text-[10px] text-slate-500">
                                المتبقي: {(t.total_invoice_amount - (t.credit > 0 ? t.credit : t.debit)).toLocaleString()}
                              </span>
                            )}
                            <p className="text-xs text-slate-500">{t.invoice_serial || '---'}</p>
                            {t.notes && (
                              <p className="text-[10px] text-slate-400 mt-1 italic border-t border-slate-100 pt-1">
                                {t.notes}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex flex-wrap gap-1">
                            {getPaymentMethods(t).map(m => (
                              <span key={m} className="px-1.5 py-0.5 rounded border border-slate-200 text-[10px] text-slate-500">{m}</span>
                            ))}
                          </div>
                        </td>
                        <td className={cn(
                          "px-6 py-4 text-sm font-bold tabular-nums",
                          t.credit > 0 ? "text-emerald-600" : "text-red-600"
                        )}>
                          {t.credit > 0 ? `+${t.credit.toLocaleString()}` : `-${t.debit.toLocaleString()}`}
                        </td>
                        <td className="px-6 py-4">
                          <button 
                            onClick={() => handleDelete(t.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-all"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="px-6 py-12 text-center text-slate-400">
                        <div className="flex flex-col items-center gap-2">
                          <AlertCircle className="w-8 h-8 opacity-20" />
                          <p>لا توجد عمليات مطابقة للبحث</p>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </main>

      {/* Daily Report Modal */}
      {showReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <Card className="max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white z-10">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <CalendarIcon className="w-5 h-5 text-amber-600" />
                التقرير اليومي - {format(new Date(), 'dd MMMM yyyy', { locale: ar })}
              </h2>
              <button 
                onClick={() => setShowReport(false)}
                className="p-2 hover:bg-slate-100 rounded-full transition-colors"
              >
                <PlusCircle className="w-6 h-6 rotate-45 text-slate-400" />
              </button>
            </div>

            <div className="p-6 space-y-8">
              {dailyReportData.count === 0 ? (
                <div className="text-center py-12 text-slate-400">
                  <AlertCircle className="w-12 h-12 mx-auto mb-4 opacity-20" />
                  <p>لا توجد عمليات مسجلة لهذا اليوم حتى الآن</p>
                </div>
              ) : (
                <>
                  {/* Summary Header */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="p-4 bg-slate-900 text-white rounded-xl shadow-lg shadow-slate-900/20">
                      <p className="text-[10px] uppercase tracking-wider opacity-70 mb-1 font-bold">إجمالي العمليات اليوم</p>
                      <p className="text-2xl font-bold tabular-nums">{dailyReportData.count}</p>
                    </div>
                    <div className="p-4 bg-amber-600 text-white rounded-xl shadow-lg shadow-amber-600/20">
                      <p className="text-[10px] uppercase tracking-wider opacity-70 mb-1 font-bold">الرصيد الافتتاحي اليوم</p>
                      <p className="text-2xl font-bold tabular-nums">{dailyReportData.openingBalance.toLocaleString()} ج.م</p>
                    </div>
                    <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-sm">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-1 font-bold">صافي حركة اليوم</p>
                      <p className={cn("text-2xl font-bold tabular-nums", 
                        (dailyReportData.cashTotal + (Object.values(dailyReportData.externalAccounts) as number[]).reduce((a, b) => a + b, 0)) >= 0 
                          ? "text-emerald-600" 
                          : "text-red-600"
                      )}>
                        {(dailyReportData.cashTotal + (Object.values(dailyReportData.externalAccounts) as number[]).reduce((a, b) => a + b, 0)).toLocaleString()} <span className="text-xs font-normal">ج.م</span>
                      </p>
                    </div>
                  </div>

                  {/* Incoming Summary */}
                  <section>
                    <h3 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-4 border-b border-slate-100 pb-2 flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-emerald-500" />
                      إجمالي الوارد حسب النوع
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                      {Object.entries(dailyReportData.incomingByType).map(([type, amount]) => (
                        <div key={type} className="p-3 bg-emerald-50 rounded-lg border border-emerald-100">
                          <p className="text-xs text-emerald-600 font-bold mb-1">{type}</p>
                          <p className="text-lg font-bold tabular-nums text-emerald-700">{amount.toLocaleString()} <span className="text-[10px] font-normal">ج.م</span></p>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Expenses Summary */}
                  <section>
                    <h3 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-4 border-b border-slate-100 pb-2 flex items-center gap-2">
                      <TrendingDown className="w-4 h-4 text-red-500" />
                      تفاصيل المصروفات
                    </h3>
                    <div className="space-y-2">
                      {Object.entries(dailyReportData.expensesByType).length > 0 ? (
                        Object.entries(dailyReportData.expensesByType).map(([type, amount]) => (
                          <div key={type} className="flex items-center justify-between p-3 bg-red-50 rounded-lg border border-red-100">
                            <span className="text-sm font-bold text-red-700">{type}</span>
                            <span className="text-lg font-bold tabular-nums text-red-700">{amount.toLocaleString()} ج.م</span>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-slate-400 italic">لا توجد مصروفات مسجلة اليوم</p>
                      )}
                    </div>
                  </section>

                  {/* Cash vs External */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <section>
                      <h3 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-4 border-b border-slate-100 pb-2 flex items-center gap-2">
                        <Wallet className="w-4 h-4 text-amber-500" />
                        نقدية الخزنة
                      </h3>
                      <div className="p-4 bg-amber-600 rounded-xl text-white shadow-lg shadow-amber-600/20">
                        <p className="text-xs opacity-80 mb-1">صافي النقدية اليوم</p>
                        <p className="text-2xl font-bold tabular-nums">{dailyReportData.cashTotal.toLocaleString()} ج.م</p>
                      </div>
                    </section>

                    <section>
                      <h3 className="text-sm font-bold text-slate-400 uppercase tracking-widest mb-4 border-b border-slate-100 pb-2 flex items-center gap-2">
                        <Filter className="w-4 h-4 text-slate-400" />
                        الحسابات الخارجية
                      </h3>
                      <div className="space-y-2">
                        {(Object.entries(dailyReportData.externalAccounts) as [string, number][]).map(([method, amount]) => (
                          <div key={method} className="flex items-center justify-between p-2 border-b border-slate-100">
                            <span className="text-sm font-medium text-slate-600">{method}</span>
                            <span className={cn("text-sm font-bold tabular-nums", amount >= 0 ? "text-emerald-600" : "text-red-600")}>
                              {amount > 0 ? '+' : ''}{amount.toLocaleString()} ج.م
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>
                </>
              )}
            </div>

            <div className="p-6 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row gap-3">
              <button 
                onClick={() => window.print()}
                className="flex-1 py-3 bg-slate-900 text-white rounded-lg font-bold hover:bg-slate-800 transition-colors flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                طباعة التقرير
              </button>
              <button 
                onClick={exportDailyReportToExcel}
                className="flex-1 py-3 bg-emerald-600 text-white rounded-lg font-bold hover:bg-emerald-700 transition-colors flex items-center justify-center gap-2"
              >
                <FileSpreadsheet className="w-4 h-4" />
                تصدير إكسيل
              </button>
            </div>
          </Card>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteId && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="p-6 text-center">
              <div className="w-16 h-16 bg-red-50 rounded-full flex items-center justify-center mx-auto mb-4">
                <Trash2 className="w-8 h-8 text-red-600" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-2">تأكيد الحذف</h3>
              <p className="text-slate-500 text-sm mb-6">هل أنت متأكد من رغبتك في حذف هذه العملية؟ لا يمكن التراجع عن هذا الإجراء.</p>
              
              <div className="flex flex-col sm:flex-row gap-3">
                <button 
                  onClick={confirmDelete}
                  disabled={isDeleting}
                  className="flex-1 py-3 bg-red-600 hover:bg-red-700 disabled:bg-slate-300 text-white rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
                >
                  {isDeleting ? "جاري الحذف..." : "نعم، احذف"}
                </button>
                <button 
                  onClick={() => setDeleteId(null)}
                  disabled={isDeleting}
                  className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
