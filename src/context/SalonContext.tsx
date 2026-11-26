import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import {
  Employee,
  ServiceCatalogItem,
  ProductCatalogItem,
  TransactionEntry,
  EmployeePerformanceSummary,
  DailyFinancialSummary,
  ActiveTab,
} from '../types';
import {
  INITIAL_EMPLOYEES,
  INITIAL_SERVICES,
  INITIAL_PRODUCTS,
  getInitialTransactions,
  DEMO_EMPLOYEE_IDS,
  DEMO_SERVICE_IDS,
  DEMO_PRODUCT_IDS,
  DEMO_TRANSACTION_IDS,
} from '../data/seedData';
import { getTodayDateString } from '../utils/formatters';
import { fetchServerData, saveServerData, SalonSyncPayload } from '../services/api';

interface SalonContextType {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;

  employees: Employee[];
  services: ServiceCatalogItem[];
  products: ProductCatalogItem[];
  transactions: TransactionEntry[];

  // Employee CRUD
  addEmployee: (emp: Omit<Employee, 'id' | 'createdAt'>) => void;
  updateEmployee: (id: string, emp: Partial<Employee>) => void;
  deleteEmployee: (id: string) => { success: boolean; message?: string };

  // Services Catalog CRUD
  addService: (srv: Omit<ServiceCatalogItem, 'id'>) => void;
  updateService: (id: string, srv: Partial<ServiceCatalogItem>) => void;
  deleteService: (id: string) => void;

  // Products / Insumos Catalog CRUD
  addProduct: (prod: Omit<ProductCatalogItem, 'id'>) => void;
  updateProduct: (id: string, prod: Partial<ProductCatalogItem>) => void;
  deleteProduct: (id: string) => void;

  // Transactions CRUD
  addTransaction: (tx: Omit<TransactionEntry, 'id' | 'ticketNumber' | 'createdAt'>) => TransactionEntry;
  updateTransaction: (id: string, tx: Partial<TransactionEntry>) => void;
  deleteTransaction: (id: string) => void;

  // Reporting & Computations
  getDailySummary: (date?: string) => DailyFinancialSummary;
  getEmployeePerformance: (startDate: string, endDate: string) => EmployeePerformanceSummary[];

  // Quick Action
  openNewSaleModal: () => void;
  isNewSaleModalOpen: boolean;
  setIsNewSaleModalOpen: (open: boolean) => void;

  resetToDemoData: () => void;
}

const SalonContext = createContext<SalonContextType | undefined>(undefined);

const STORAGE_KEYS = {
  EMPLOYEES: 'olga_salon_employees_v3',
  SERVICES: 'olga_salon_services_v3',
  PRODUCTS: 'olga_salon_products_v3',
  TRANSACTIONS: 'olga_salon_transactions_v3',
  UPDATED_AT: 'olga_salon_updated_at_v3',
  DEMO_PURGED: 'olga_demo_purged_v1',
};

function hasAnySalonData(data: {
  employees: Employee[];
  services: ServiceCatalogItem[];
  products: ProductCatalogItem[];
  transactions: TransactionEntry[];
}): boolean {
  return (
    data.employees.length > 0 ||
    data.services.length > 0 ||
    data.products.length > 0 ||
    data.transactions.length > 0
  );
}

function purgeDemoRecords<T extends {
  employees: Employee[];
  services: ServiceCatalogItem[];
  products: ProductCatalogItem[];
  transactions: TransactionEntry[];
}>(data: T): { cleaned: T; changed: boolean } {
  const realTransactions = data.transactions.filter(t => !DEMO_TRANSACTION_IDS.has(t.id));

  const referencedEmployeeIds = new Set(realTransactions.map(t => t.employeeId));
  const referencedServiceIds = new Set(
    realTransactions.flatMap(t => t.services.map(s => s.serviceId))
  );

  const cleanedEmployees = data.employees.filter(
    e => !DEMO_EMPLOYEE_IDS.has(e.id) || referencedEmployeeIds.has(e.id)
  );
  const cleanedServices = data.services.filter(
    s => !DEMO_SERVICE_IDS.has(s.id) || referencedServiceIds.has(s.id)
  );
  const cleanedProducts = data.products.filter(p => !DEMO_PRODUCT_IDS.has(p.id));

  const changed =
    cleanedEmployees.length !== data.employees.length ||
    cleanedServices.length !== data.services.length ||
    cleanedProducts.length !== data.products.length ||
    realTransactions.length !== data.transactions.length;

  return {
    cleaned: {
      ...data,
      employees: cleanedEmployees,
      services: cleanedServices,
      products: cleanedProducts,
      transactions: realTransactions,
    },
    changed,
  };
}

// Helper to determine year-week string (e.g., '2026-W45')
function getYearWeekKey(dateStr: string): string {
  try {
    const d = new Date(dateStr + 'T12:00:00Z');
    const target = new Date(d.valueOf());
    const dayNr = (d.getUTCDay() + 6) % 7;
    target.setUTCDate(target.getUTCDate() - dayNr + 3);
    const firstThursday = target.valueOf();
    target.setUTCMonth(0, 1);
    if (target.getUTCDay() !== 4) {
      target.setUTCMonth(0, 1 + ((4 - target.getUTCDay() + 7) % 7));
    }
    const weekNumber = 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);
    return `${target.getUTCFullYear()}-W${String(weekNumber).padStart(2, '0')}`;
  } catch {
    return dateStr;
  }
}

export const SalonProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('ventas');
  const [isNewSaleModalOpen, setIsNewSaleModalOpen] = useState(false);

  const loadInitialLocalData = () => {
    let emp: Employee[] = INITIAL_EMPLOYEES;
    let srv: ServiceCatalogItem[] = INITIAL_SERVICES;
    let prod: ProductCatalogItem[] = INITIAL_PRODUCTS;
    let tx: TransactionEntry[] = getInitialTransactions();

    try {
      const sEmp = localStorage.getItem(STORAGE_KEYS.EMPLOYEES);
      const sSrv = localStorage.getItem(STORAGE_KEYS.SERVICES);
      const sProd = localStorage.getItem(STORAGE_KEYS.PRODUCTS);
      const sTx = localStorage.getItem(STORAGE_KEYS.TRANSACTIONS);
      if (sEmp) emp = JSON.parse(sEmp);
      if (sSrv) srv = JSON.parse(sSrv);
      if (sProd) prod = JSON.parse(sProd);
      if (sTx) tx = JSON.parse(sTx);
    } catch {
      // ignore parse errors
    }

    // Limpieza única de los datos de prueba anteriores sin borrar datos reales del salón
    try {
      if (!localStorage.getItem(STORAGE_KEYS.DEMO_PURGED)) {
        const { cleaned, changed } = purgeDemoRecords({
          employees: emp,
          services: srv,
          products: prod,
          transactions: tx,
        });
        emp = cleaned.employees;
        srv = cleaned.services;
        prod = cleaned.products;
        tx = cleaned.transactions;
        localStorage.setItem(STORAGE_KEYS.DEMO_PURGED, '1');
        if (changed) {
          localStorage.setItem(STORAGE_KEYS.EMPLOYEES, JSON.stringify(emp));
          localStorage.setItem(STORAGE_KEYS.SERVICES, JSON.stringify(srv));
          localStorage.setItem(STORAGE_KEYS.PRODUCTS, JSON.stringify(prod));
          localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(tx));
        }
      }
    } catch {
      // ignore storage errors
    }

    return { emp, srv, prod, tx };
  };

  const initialLocal = useRef(loadInitialLocalData());
  const [employees, setEmployees] = useState<Employee[]>(initialLocal.current.emp);
  const [services, setServices] = useState<ServiceCatalogItem[]>(initialLocal.current.srv);
  const [products, setProducts] = useState<ProductCatalogItem[]>(initialLocal.current.prod);
  const [transactions, setTransactions] = useState<TransactionEntry[]>(initialLocal.current.tx);

  // Control flags to prevent empty-overwrite races on mount or across devices
  const isHydratedRef = useRef(false);
  const isDirtyRef = useRef(false);
  const lastUpdatedAtRef = useRef<string>(
    (() => {
      try {
        return localStorage.getItem(STORAGE_KEYS.UPDATED_AT) || '';
      } catch {
        return '';
      }
    })()
  );

  const persistLocalSnapshot = (
    emp: Employee[],
    srv: ServiceCatalogItem[],
    prod: ProductCatalogItem[],
    tx: TransactionEntry[],
    updatedAt?: string
  ) => {
    try {
      localStorage.setItem(STORAGE_KEYS.EMPLOYEES, JSON.stringify(emp));
      localStorage.setItem(STORAGE_KEYS.SERVICES, JSON.stringify(srv));
      localStorage.setItem(STORAGE_KEYS.PRODUCTS, JSON.stringify(prod));
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(tx));
      if (updatedAt) {
        localStorage.setItem(STORAGE_KEYS.UPDATED_AT, updatedAt);
        lastUpdatedAtRef.current = updatedAt;
      }
    } catch (e) {
      console.error('Error saving local snapshot:', e);
    }
  };

  const applyServerSnapshot = (serverData: SalonSyncPayload) => {
    setEmployees(serverData.employees);
    setServices(serverData.services);
    setProducts(serverData.products);
    setTransactions(serverData.transactions);
    persistLocalSnapshot(
      serverData.employees,
      serverData.services,
      serverData.products,
      serverData.transactions,
      serverData.updatedAt
    );
  };

  // Initial fetch from server & cross-device sync
  useEffect(() => {
    let isMounted = true;

    async function initSync() {
      const rawServerData = await fetchServerData();
      if (!isMounted) return;

      const localState = {
        employees: initialLocal.current.emp,
        services: initialLocal.current.srv,
        products: initialLocal.current.prod,
        transactions: initialLocal.current.tx,
      };
      const localHasData = hasAnySalonData(localState);

      if (rawServerData) {
        // Purge any lingering demo IDs from server data if still present
        const { cleaned: serverCleaned, changed: serverHadDemo } = purgeDemoRecords(rawServerData);
        const serverHasData = hasAnySalonData(serverCleaned);

        if (serverHasData) {
          const serverUpdatedAt = serverCleaned.updatedAt || '';
          const localUpdatedAt = lastUpdatedAtRef.current || '';

          // If local is empty OR server is newer/equal OR we just cleaned demo data from server, adopt server state
          if (!localHasData || !localUpdatedAt || serverUpdatedAt >= localUpdatedAt || serverHadDemo) {
            applyServerSnapshot(serverCleaned);
            if (serverHadDemo) {
              const cleanTimestamp = new Date().toISOString();
              lastUpdatedAtRef.current = cleanTimestamp;
              localStorage.setItem(STORAGE_KEYS.UPDATED_AT, cleanTimestamp);
              await saveServerData({
                ...serverCleaned,
                updatedAt: cleanTimestamp,
                forceClear: true,
              });
            }
          } else {
            // Local device has newer unsaved changes than server -> push local to server
            await saveServerData({
              ...localState,
              updatedAt: localUpdatedAt,
            });
          }
        } else if (localHasData) {
          // Server had only empty/demo data, while this device has real data -> restore server
          const now = lastUpdatedAtRef.current || new Date().toISOString();
          lastUpdatedAtRef.current = now;
          localStorage.setItem(STORAGE_KEYS.UPDATED_AT, now);
          await saveServerData({
            ...localState,
            updatedAt: now,
            forceClear: true,
          });
        } else if (serverHadDemo) {
          // Server had demo records and both are now empty -> persist clean empty state on server
          const now = new Date().toISOString();
          lastUpdatedAtRef.current = now;
          localStorage.setItem(STORAGE_KEYS.UPDATED_AT, now);
          await saveServerData({
            ...serverCleaned,
            updatedAt: now,
            forceClear: true,
          });
        }
      } else if (localHasData) {
        // Server returned null (e.g. fresh deploy on ephemeral storage) -> automatically restore from device!
        const now = lastUpdatedAtRef.current || new Date().toISOString();
        lastUpdatedAtRef.current = now;
        localStorage.setItem(STORAGE_KEYS.UPDATED_AT, now);
        await saveServerData({
          ...localState,
          updatedAt: now,
        });
      }

      isHydratedRef.current = true;
    }

    initSync();

    const pullLatestFromServer = async () => {
      if (!isHydratedRef.current || isDirtyRef.current) return;
      const rawServerData = await fetchServerData();
      if (!isMounted || !rawServerData || isDirtyRef.current) return;
      const { cleaned: serverCleaned } = purgeDemoRecords(rawServerData);
      if (!hasAnySalonData(serverCleaned)) return;

      if (serverCleaned.updatedAt && serverCleaned.updatedAt > lastUpdatedAtRef.current) {
        applyServerSnapshot(serverCleaned);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        pullLatestFromServer();
      }
    };

    window.addEventListener('focus', pullLatestFromServer);
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(pullLatestFromServer, 20000);

    return () => {
      isMounted = false;
      window.removeEventListener('focus', pullLatestFromServer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
    };
  }, []);

  // Save ONLY when user actually performs a mutation (never overwrite server on initial mount)
  useEffect(() => {
    if (!isHydratedRef.current || !isDirtyRef.current) return;
    isDirtyRef.current = false;

    const now = new Date().toISOString();
    persistLocalSnapshot(employees, services, products, transactions, now);

    saveServerData({
      employees,
      services,
      products,
      transactions,
      updatedAt: now,
      forceClear: true,
    }).then(res => {
      if (res.skippedEmptyOverwrite && res.existing) {
        applyServerSnapshot(res.existing);
      }
    });
  }, [employees, services, products, transactions]);

  // Employee CRUD
  const addEmployee = (empData: Omit<Employee, 'id' | 'createdAt'>) => {
    isDirtyRef.current = true;
    const newEmp: Employee = {
      ...empData,
      id: `emp-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    setEmployees(prev => [newEmp, ...prev]);
  };

  const updateEmployee = (id: string, empData: Partial<Employee>) => {
    isDirtyRef.current = true;
    setEmployees(prev =>
      prev.map(emp => (emp.id === id ? { ...emp, ...empData } : emp))
    );
  };

  const deleteEmployee = (id: string): { success: boolean; message?: string } => {
    isDirtyRef.current = true;
    const hasTransactions = transactions.some(t => t.employeeId === id);
    if (hasTransactions) {
      setEmployees(prev =>
        prev.map(emp => (emp.id === id ? { ...emp, isActive: false } : emp))
      );
      return {
        success: true,
        message: 'El empleado tiene historial de servicios. Se marcó como Inactivo para cuidar los números contables.',
      };
    }
    setEmployees(prev => prev.filter(emp => emp.id !== id));
    return { success: true };
  };

  // Services Catalog CRUD
  const addService = (srvData: Omit<ServiceCatalogItem, 'id'>) => {
    isDirtyRef.current = true;
    const newSrv: ServiceCatalogItem = {
      ...srvData,
      id: `srv-${Date.now()}`,
    };
    setServices(prev => [...prev, newSrv]);
  };

  const updateService = (id: string, srvData: Partial<ServiceCatalogItem>) => {
    isDirtyRef.current = true;
    setServices(prev =>
      prev.map(srv => (srv.id === id ? { ...srv, ...srvData } : srv))
    );
  };

  const deleteService = (id: string) => {
    isDirtyRef.current = true;
    setServices(prev => prev.filter(srv => srv.id !== id));
  };

  // Products / Insumos Catalog CRUD
  const addProduct = (prodData: Omit<ProductCatalogItem, 'id'>) => {
    isDirtyRef.current = true;
    const newProd: ProductCatalogItem = {
      ...prodData,
      id: `prod-${Date.now()}`,
    };
    setProducts(prev => [...prev, newProd]);
  };

  const updateProduct = (id: string, prodData: Partial<ProductCatalogItem>) => {
    isDirtyRef.current = true;
    setProducts(prev =>
      prev.map(prod => (prod.id === id ? { ...prod, ...prodData } : prod))
    );
  };

  const deleteProduct = (id: string) => {
    isDirtyRef.current = true;
    setProducts(prev => prev.filter(prod => prod.id !== id));
  };

  // Transaction CRUD
  const addTransaction = (txData: Omit<TransactionEntry, 'id' | 'ticketNumber' | 'createdAt'>): TransactionEntry => {
    isDirtyRef.current = true;
    const nextTicketNum = `TK-${1000 + transactions.length + 1}`;

    const newTx: TransactionEntry = {
      ...txData,
      id: `tx-${Date.now()}`,
      ticketNumber: nextTicketNum,
      createdAt: new Date().toISOString(),
    };

    setTransactions(prev => [newTx, ...prev]);

    return newTx;
  };

  const updateTransaction = (id: string, txData: Partial<TransactionEntry>) => {
    isDirtyRef.current = true;
    setTransactions(prev =>
      prev.map(tx => (tx.id === id ? { ...tx, ...txData } : tx))
    );
  };

  const deleteTransaction = (id: string) => {
    isDirtyRef.current = true;
    setTransactions(prev => prev.filter(tx => tx.id !== id));
  };

  // Daily Financial Summary
  const getDailySummary = (targetDate?: string): DailyFinancialSummary => {
    const date = targetDate || getTodayDateString();
    const dayTransactions = transactions.filter(t => date === 'all' || t.date === date);

    let totalServiceAmount = 0;
    let totalTips = 0;
    let totalProductCostConsumed = 0;
    let totalCommissionableBase = 0;
    let totalServicesCount = 0;
    let totalCommissionsPayable = 0;

    const paymentTotals = {
      tarjeta: 0,
      efectivo: 0,
      transferencia: 0,
      otro: 0,
    };

    dayTransactions.forEach(tx => {
      const tip = tx.tipAmount || 0;
      const collected = tx.totalTransactionAmount ?? (tx.totalServiceAmount + tip);

      totalServiceAmount += tx.totalServiceAmount;
      totalTips += tip;
      totalProductCostConsumed += tx.totalProductCost;
      totalCommissionableBase += tx.totalCommissionableBase;
      totalServicesCount += tx.services.length;
      totalCommissionsPayable += tx.totalCommissionEarned;

      if (tx.paymentMethod in paymentTotals) {
        paymentTotals[tx.paymentMethod] += collected;
      } else {
        paymentTotals.otro += collected;
      }
    });

    const totalRevenue = totalServiceAmount;
    const totalCollected = totalServiceAmount + totalTips;
    const salonNetMargin = totalRevenue - totalCommissionsPayable;

    return {
      date,
      totalRevenue,
      totalCollected,
      totalTips,
      totalServicesCount,
      totalServiceAmount,
      totalProductCostConsumed,
      totalCommissionableBase,
      totalTransactionsCount: dayTransactions.length,
      totalCommissionsPayable,
      salonNetMargin,
      paymentTotals,
    };
  };

  // Employee Performance Report over date range
  // NOTE: Weekly Cleaning Cost is deducted per active week in range
  // NOTE: Tips (Propinas) are 100% for the employee and never reduce or enter commission math
  const getEmployeePerformance = (startDate: string, endDate: string): EmployeePerformanceSummary[] => {
    const filteredTx = transactions.filter(t => {
      return t.date >= startDate && t.date <= endDate;
    });

    return employees.map(emp => {
      const empTickets = filteredTx.filter(t => t.employeeId === emp.id);

      // Count unique weeks worked by this employee in the range
      const uniqueWeeks = new Set(empTickets.map(t => getYearWeekKey(t.date)));
      const weeksCount = uniqueWeeks.size;

      let totalServiceRevenue = 0;
      let totalProductCostDeducted = 0;
      let totalServicesRendered = 0;
      let calculatedCommission = 0;
      let totalTips = 0;

      empTickets.forEach(ticket => {
        totalServiceRevenue += ticket.totalServiceAmount;
        totalProductCostDeducted += ticket.totalProductCost;
        totalServicesRendered += ticket.services.length;
        calculatedCommission += ticket.totalCommissionEarned;
        totalTips += ticket.tipAmount || 0;
      });

      const totalCommissionableBase = Math.max(0, totalServiceRevenue - totalProductCostDeducted);

      // Weekly cleaning cost deduction: weeksCount * emp.weeklyCleaningCost
      const totalCleaningDeduction = weeksCount * emp.weeklyCleaningCost;

      // Net commission after cleaning, plus 100% of tips (tips never penalized)
      const netCommissionAfterCleaning = Math.max(0, calculatedCommission - totalCleaningDeduction);
      const netEarnings = netCommissionAfterCleaning + totalTips;

      // Salon retained = Total Service Revenue - Net Commission paid from services
      const salonRetainedRevenue = totalServiceRevenue - netCommissionAfterCleaning;

      return {
        employeeId: emp.id,
        employeeName: emp.fullName,
        commissionPercentage: emp.commissionPercentage,
        weeklyCleaningCostRate: emp.weeklyCleaningCost,
        weeksCount,
        totalTicketsCount: empTickets.length,
        totalServicesRendered,
        totalServiceRevenue,
        totalProductCostDeducted,
        totalCommissionableBase,
        calculatedCommission,
        totalTips,
        totalCleaningDeduction,
        netEarnings,
        salonRetainedRevenue,
      };
    });
  };

  const openNewSaleModal = () => setIsNewSaleModalOpen(true);

  const resetToDemoData = () => {
    isDirtyRef.current = true;
    setEmployees([]);
    setServices([]);
    setProducts([]);
    setTransactions([]);
  };

  return (
    <SalonContext.Provider
      value={{
        activeTab,
        setActiveTab,
        employees,
        services,
        products,
        transactions,
        addEmployee,
        updateEmployee,
        deleteEmployee,
        addService,
        updateService,
        deleteService,
        addProduct,
        updateProduct,
        deleteProduct,
        addTransaction,
        updateTransaction,
        deleteTransaction,
        getDailySummary,
        getEmployeePerformance,
        openNewSaleModal,
        isNewSaleModalOpen,
        setIsNewSaleModalOpen,
        resetToDemoData,
      }}
    >
      {children}
    </SalonContext.Provider>
  );
};

export const useSalon = () => {
  const context = useContext(SalonContext);
  if (!context) {
    throw new Error('useSalon must be used within a SalonProvider');
  }
  return context;
};
