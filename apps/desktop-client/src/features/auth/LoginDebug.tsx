import React, { useState, useEffect } from 'react';
import { db } from '@pulse/core-logic';
import { Info, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

export const LoginDebug: React.FC = () => {
  const [dbInfo, setDbInfo] = useState<{
    totalCashiers: number;
    activeCashiers: number;
    cashiers: Array<{ username: string; role: string; is_active: boolean }>;
    dbName: string;
    dbVersion: number;
  } | null>(null);
  const [showDebug, setShowDebug] = useState(false);

  useEffect(() => {
    loadDbInfo();
  }, []);

  const loadDbInfo = async () => {
    try {
      await db.open();
      const allCashiers = await db.cashiers.toArray();
      const activeCashiers = allCashiers.filter(c => c.is_active && !c._deleted);
      
      setDbInfo({
        totalCashiers: allCashiers.length,
        activeCashiers: activeCashiers.length,
        cashiers: allCashiers.map(c => ({
          username: c.username,
          role: c.role,
          is_active: c.is_active,
        })),
        dbName: db.name,
        dbVersion: db.verno,
      });
    } catch (error) {
      console.error('Failed to load DB info:', error);
      toast.error('Failed to load database info');
    }
  };

  if (!showDebug) {
    return (
      <button
        onClick={() => setShowDebug(true)}
        className="fixed bottom-4 right-4 p-2 bg-gray-800/80 hover:bg-gray-700 text-white rounded-lg shadow-lg transition-colors z-50"
        title="Show debug info"
      >
        <Info className="w-5 h-5" />
      </button>
    );
  }

  return (
    <div className="fixed bottom-4 right-4 bg-gray-800/95 text-white p-4 rounded-lg shadow-2xl max-w-md z-50">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-semibold flex items-center gap-2">
          <Info className="w-4 h-4" />
          Debug Info
        </h3>
        <div className="flex gap-2">
          <button
            onClick={loadDbInfo}
            className="text-gray-400 hover:text-white"
            title="Refresh"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            onClick={() => setShowDebug(false)}
            className="text-gray-400 hover:text-white"
          >
            ✕
          </button>
        </div>
      </div>

      {dbInfo ? (
        <div className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-gray-300">Database:</span>
            <span className="font-mono">{dbInfo.dbName} v{dbInfo.dbVersion}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-300">Total Cashiers:</span>
            <span className="font-mono">{dbInfo.totalCashiers}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-300">Active Cashiers:</span>
            <span className="font-mono">{dbInfo.activeCashiers}</span>
          </div>
          
          {dbInfo.cashiers.length > 0 ? (
            <div className="mt-3 pt-3 border-t border-gray-600">
              <div className="text-xs text-gray-400 mb-2">Cashiers:</div>
              {dbInfo.cashiers.map((c, i) => (
                <div key={i} className="flex gap-2 text-xs mb-1">
                  <span className={c.is_active ? 'text-green-400' : 'text-red-400'}>●</span>
                  <span className="font-mono">{c.username}</span>
                  <span className="text-gray-400">({c.role})</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-3 pt-3 border-t border-gray-600">
              <div className="text-xs text-yellow-400 mb-2">⚠️ No cashiers in database!</div>
            </div>
          )}
        </div>
      ) : (
        <div className="text-sm text-gray-400">Loading...</div>
      )}
    </div>
  );
};
