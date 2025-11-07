'use client';

import React, { useEffect, useState } from 'react';
import Web3 from 'web3';

declare global {
  interface Window {
    ethereum?: any;
  }
}

const SEP_RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const SEPOLIA_CHAIN_ID_HEX = '0xaa36a7';
const EXPLORER_TX = (h: string) => `https://sepolia.etherscan.io/tx/${h}`;
const CONTRACT_ADDRESS = '0x24264663B5F4AbcC72e03F75b4D147B5E0149B5a';
const DEPLOY_BLOCK = Number(process.env.NEXT_PUBLIC_DEPLOY_BLOCK || 0);
const MAX_RANGE = 50_000;

const CONTRACT_ABI = [
  {
    inputs: [
      { internalType: 'string', name: 'content', type: 'string' },
      { internalType: 'string', name: 'tag', type: 'string' },
    ],
    name: 'post',
    outputs: [],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: 'address', name: 'user', type: 'address' },
      { indexed: false, internalType: 'string', name: 'content', type: 'string' },
      { indexed: true, internalType: 'string', name: 'tag', type: 'string' },
    ],
    name: 'NewPost',
    type: 'event',
  },
] as const;

type PostItem = {
  user: string;
  content: string;
  tag: string;
  blockNumber: number;
  txHash: string;
};

export default function PosterApp() {
  const [account, setAccount] = useState('');
  const [web3Write, setWeb3Write] = useState<any>(null);
  const [web3Read, setWeb3Read] = useState<any>(null);
  const [contractRead, setContractRead] = useState<any>(null);
  const [content, setContent] = useState('');
  const [tag, setTag] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [allPosts, setAllPosts] = useState<PostItem[]>([]);
  const [filteredPosts, setFilteredPosts] = useState<PostItem[]>([]);
  const [loadingPost, setLoadingPost] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const w3 = new Web3(new Web3.providers.HttpProvider(SEP_RPC));
    setWeb3Read(w3);

    if (!Web3.utils.isAddress(CONTRACT_ADDRESS)) {
      setMsg('❌ Некорректный адрес контракта.');
      return;
    }

    (async () => {
      try {
        const code = await w3.eth.getCode(CONTRACT_ADDRESS);
        if (!code || code === '0x') {
          setMsg('❌ На этом адресе нет контракта в сети Sepolia.');
          return;
        }

        const c = new w3.eth.Contract(CONTRACT_ABI as any, CONTRACT_ADDRESS);
        setContractRead(c);
        console.log('✅ Контракт инициализирован');
      } catch (e: any) {
        setMsg(e?.message ?? '❌ Не удалось инициализировать контракт');
      }
    })();
  }, []);

  const short = (a: string) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');

  // Декодирование тега из входных данных транзакции
  const decodeTagFromTxInput = (input?: string, web3Instance?: any): string => {
    try {
      if (!web3Instance || !input || !input.startsWith('0x') || input.length < 10) return '';
      const encodedParams = '0x' + input.slice(10);
      const dec: any = web3Instance.eth.abi.decodeParameters(
        [
          { type: 'string', name: 'content' },
          { type: 'string', name: 'tag' },
        ],
        encodedParams
      );
      return dec.tag || dec[1] || '';
    } catch (e) {
      console.error('Ошибка декодирования тега:', e);
      return '';
    }
  };

  // Получение событий по блокам с chunking
  const getEventsChunked = async (from: number, to: number) => {
    if (!contractRead) return [];
    const res: any[] = [];
    for (let start = from; start <= to; start += MAX_RANGE) {
      const end = Math.min(start + MAX_RANGE - 1, to);
      console.log(`📦 Загружаем события с блока ${start} по ${end}...`);
      const chunk = await contractRead.getPastEvents('NewPost', { fromBlock: start, toBlock: end });
      res.push(...chunk);
    }
    return res;
  };

  // Подключение кошелька
  const handleConnect = async () => {
    setMsg('');
    if (typeof window === 'undefined' || !window.ethereum) {
      setMsg('❌ MetaMask не найден.');
      return;
    }

    try {
      const accounts: string[] = await window.ethereum.request({
        method: 'eth_requestAccounts',
      });
      const chainId: string = await window.ethereum.request({
        method: 'eth_chainId',
      });

      if (chainId !== SEPOLIA_CHAIN_ID_HEX) {
        try {
          await window.ethereum.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: SEPOLIA_CHAIN_ID_HEX }],
          });
        } catch {
          setMsg('❌ Переключи сеть MetaMask на Sepolia.');
          return;
        }
      }

      const w3w = new Web3(window.ethereum);
      const code = await w3w.eth.getCode(CONTRACT_ADDRESS);
      if (!code || code === '0x') {
        setMsg('❌ Контракт не найден на этом адресе в сети Sepolia.');
        return;
      }

      setAccount(accounts[0] || '');
      setWeb3Write(w3w);
      setMsg('✅ Успешно подключено!');
      
      // Загружаем посты после подключения
      await loadPosts();
    } catch (e: any) {
      setMsg(e?.message || '❌ Ошибка подключения');
    }
  };

  // Отправка поста
  const sendPost = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    if (!web3Write || !account) return setMsg('❌ Сначала подключи MetaMask.');
    if (!content.trim() || !tag.trim()) return setMsg('❌ Заполни текст и тег.');

    try {
      setLoadingPost(true);
      const contractWrite: any = new web3Write.eth.Contract(CONTRACT_ABI as any, CONTRACT_ADDRESS);
      const tx = await contractWrite.methods.post(content.trim(), tag.trim()).send({ from: account });
      setContent('');
      setTag('');
      setMsg(`✅ Пост отправлен: ${tx.transactionHash}`);
      console.log('📤 Пост отправлен:', tx);
      
      // Перезагружаем посты
      setTimeout(() => loadPosts(), 2000);
    } catch (e: any) {
      setMsg(e?.message || '❌ Не удалось отправить пост');
      console.error('❌ Ошибка отправки:', e);
    } finally {
      setLoadingPost(false);
    }
  };

  // Загрузка постов с блокчейна
  const loadPosts = async () => {
    setMsg('');
    if (!web3Read || !contractRead) {
      setMsg('❌ Контракт не инициализирован.');
      return;
    }

    try {
      setLoadingList(true);
      
      // Получаем текущий блок
      let latest: number;
      const latestRaw: any = await web3Read.eth.getBlockNumber();
      
      if (typeof latestRaw === 'bigint') {
        latest = Number(latestRaw);
      } else if (typeof latestRaw === 'string') {
        latest = parseInt(latestRaw, 10);
      } else {
        latest = latestRaw as number;
      }

      console.log(`📍 Текущий блок: ${latest}`);

      const start = DEPLOY_BLOCK > 0 ? DEPLOY_BLOCK : Math.max(0, latest - MAX_RANGE + 1);
      console.log(`📦 Загружаем события с блока ${start} по ${latest}`);
      
      const events: any[] = await getEventsChunked(start, latest);
      console.log(`📝 Найдено событий: ${events.length}`);

      // Обрабатываем события
      const items: PostItem[] = await Promise.all(
        events.map(async (ev: any) => {
          let decodedTag = '';
          try {
            const tx = await web3Read.eth.getTransaction(ev.transactionHash);
            decodedTag = decodeTagFromTxInput(tx?.input, web3Read);
            console.log(`  📌 TX ${ev.transactionHash.slice(0, 10)}: тег = "${decodedTag}"`);
          } catch (e) {
            console.error('  ❌ Ошибка при получении TX:', e);
          }
          
          // Правильная обработка blockNumber
          let blockNum: number;
          if (typeof ev.blockNumber === 'bigint') {
            blockNum = Number(ev.blockNumber);
          } else if (typeof ev.blockNumber === 'string') {
            blockNum = parseInt(ev.blockNumber, 10);
          } else {
            blockNum = ev.blockNumber as number;
          }
          
          return {
            user: ev.returnValues.user as string,
            content: ev.returnValues.content as string,
            tag: decodedTag,
            blockNumber: blockNum,
            txHash: ev.transactionHash as string,
          };
        })
      );

      // Сортируем по новым
      const sorted = items.sort((a, b) => b.blockNumber - a.blockNumber);
      setAllPosts(sorted);
      
      // Применяем фильтр
      applyFilter(sorted, tagFilter);
      
      setMsg(
        tagFilter.trim()
          ? `🏷️ Найдено постов с тегом "${tagFilter}": ${sorted.filter(p => p.tag.toLowerCase() === tagFilter.toLowerCase()).length}`
          : `📝 Загружено постов: ${sorted.length}`
      );
      
      console.log('✅ Все посты:', sorted);
    } catch (e: any) {
      console.error('❌ Ошибка загрузки:', e);
      setMsg(e?.message || '❌ Ошибка загрузки');
    } finally {
      setLoadingList(false);
    }
  };

  // Применить фильтр
  const applyFilter = (posts: PostItem[], filterValue: string) => {
    if (!filterValue.trim()) {
      setFilteredPosts(posts);
      return;
    }

    const filterLower = filterValue.toLowerCase().trim();
    console.log(`🔍 Фильтруем по тегу: "${filterLower}"`);
    console.log(`   Все теги: ${posts.map(p => `"${p.tag}"`).join(', ')}`);
    
    const filtered = posts.filter(p => {
      const postTagLower = (p.tag || '').toLowerCase().trim();
      const match = postTagLower === filterLower;
      console.log(`   Проверяем: "${postTagLower}" === "${filterLower}" -> ${match}`);
      return match;
    });
    
    console.log(`✅ Найдено постов: ${filtered.length}`);
    setFilteredPosts(filtered);
  };

  // Обработчик изменения фильтра
  const handleFilterChange = (value: string) => {
    setTagFilter(value);
    applyFilter(allPosts, value);
  };

  // Очистить фильтр
  const handleClearFilter = async () => {
    setTagFilter('');
    setFilteredPosts(allPosts);
    setMsg(`📝 Загружено постов: ${allPosts.length}`);
  };

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' }}>
      <div style={{ maxWidth: '1000px', margin: '0 auto', padding: '24px' }}>
        {/* Заголовок */}
        <div style={{ textAlign: 'center', marginBottom: '40px', color: 'white' }}>
          <h1 style={{ fontSize: '48px', fontWeight: 'bold', margin: '0 0 8px' }}>📱 Poster</h1>
          <p style={{ fontSize: '18px', opacity: 0.9 }}>Децентрализованная социальная сеть на Ethereum Sepolia</p>
        </div>

        {/* Основной контейнер */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '24px' }}>
          {/* Левая панель - Подключение и форма */}
          <div>
            {/* Карточка подключения */}
            <div
              style={{
                background: 'white',
                borderRadius: '16px',
                padding: '24px',
                boxShadow: '0 10px 30px rgba(0,0,0,0.2)',
                marginBottom: '20px',
              }}
            >
              <h2 style={{ fontSize: '18px', fontWeight: '600', margin: '0 0 16px', color: '#1f2937' }}>
                🔐 Кошелёк
              </h2>

              {account ? (
                <div style={{ padding: '12px', background: '#ecfdf5', borderRadius: '8px', borderLeft: '4px solid #10b981' }}>
                  <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#047857', fontWeight: '600' }}>
                    ✅ ПОДКЛЮЧЕНО
                  </p>
                  <code
                    style={{
                      fontSize: '12px',
                      color: '#1f2937',
                      wordBreak: 'break-all',
                      fontFamily: 'monospace',
                    }}
                  >
                    {short(account)}
                  </code>
                </div>
              ) : (
                <button
                  onClick={handleConnect}
                  style={{
                    width: '100%',
                    padding: '12px',
                    background: '#667eea',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    transition: 'background 0.3s',
                  }}
                  onMouseOver={(e) => (e.currentTarget.style.background = '#5568d3')}
                  onMouseOut={(e) => (e.currentTarget.style.background = '#667eea')}
                >
                  🔌 Подключить MetaMask
                </button>
              )}
            </div>

            {/* Карточка создания поста */}
            {account && (
              <div
                style={{
                  background: 'white',
                  borderRadius: '16px',
                  padding: '24px',
                  boxShadow: '0 10px 30px rgba(0,0,0,0.2)',
                }}
              >
                <h2 style={{ fontSize: '18px', fontWeight: '600', margin: '0 0 16px', color: '#1f2937' }}>
                  ✍️ Новый пост
                </h2>

                <form onSubmit={sendPost} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="О чём хочешь рассказать?"
                    rows={4}
                    style={{
                      width: '100%',
                      padding: '12px',
                      borderRadius: '8px',
                      border: '1px solid #e5e7eb',
                      fontSize: '14px',
                      fontFamily: 'inherit',
                      resize: 'none',
                    }}
                  />

                  <input
                    type="text"
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    placeholder="Тег (без #)"
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #e5e7eb',
                      fontSize: '14px',
                    }}
                  />

                  <button
                    type="submit"
                    disabled={loadingPost}
                    style={{
                      padding: '12px',
                      background: loadingPost ? '#d1d5db' : '#10b981',
                      color: 'white',
                      border: 'none',
                      borderRadius: '8px',
                      fontWeight: '600',
                      cursor: loadingPost ? 'not-allowed' : 'pointer',
                      transition: 'background 0.3s',
                    }}
                  >
                    {loadingPost ? '⏳ Отправка...' : '🚀 Опубликовать'}
                  </button>
                </form>
              </div>
            )}
          </div>

          {/* Правая панель - Лента */}
          <div
            style={{
              background: 'white',
              borderRadius: '16px',
              padding: '24px',
              boxShadow: '0 10px 30px rgba(0,0,0,0.2)',
            }}
          >
            <h2 style={{ fontSize: '18px', fontWeight: '600', margin: '0 0 16px', color: '#1f2937' }}>
              📰 Лента
            </h2>

            {/* Фильтр */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
              <input
                type="text"
                value={tagFilter}
                onChange={(e) => handleFilterChange(e.target.value)}
                placeholder="🔍 Фильтр по тегу..."
                style={{
                  flex: 1,
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid #e5e7eb',
                  fontSize: '14px',
                }}
              />
              <button
                onClick={handleClearFilter}
                disabled={loadingList}
                style={{
                  padding: '10px 16px',
                  background: '#f3f4f6',
                  border: '1px solid #e5e7eb',
                  borderRadius: '8px',
                  cursor: loadingList ? 'not-allowed' : 'pointer',
                  fontWeight: '600',
                }}
              >
                {loadingList ? '⏳' : '🔄'} Обновить
              </button>
            </div>

            {/* Сообщение */}
            {msg && (
              <div
                style={{
                  padding: '12px',
                  background: msg.includes('✅') || msg.includes('📝') || msg.includes('🏷️') ? '#ecfdf5' : '#fef2f2',
                  border: `1px solid ${msg.includes('✅') || msg.includes('📝') || msg.includes('🏷️') ? '#d1fae5' : '#fecaca'}`,
                  borderRadius: '8px',
                  marginBottom: '16px',
                  fontSize: '14px',
                  color: msg.includes('✅') || msg.includes('📝') || msg.includes('🏷️') ? '#065f46' : '#991b1b',
                }}
              >
                {msg}
              </div>
            )}

            {/* Список постов */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '600px', overflowY: 'auto' }}>
              {filteredPosts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px 20px', color: '#9ca3af' }}>
                  <p style={{ fontSize: '32px', margin: '0 0 8px' }}>🦗</p>
                  <p style={{ margin: 0 }}>
                    {allPosts.length === 0 ? 'Пока нет постов. Будь первым!' : 'Постов с этим тегом не найдено'}
                  </p>
                </div>
              ) : (
                filteredPosts.map((p, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '16px',
                      background: '#f9fafb',
                      borderRadius: '12px',
                      border: '1px solid #e5e7eb',
                      transition: 'background 0.2s',
                    }}
                    onMouseOver={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                    onMouseOut={(e) => (e.currentTarget.style.background = '#f9fafb')}
                  >
                    {/* Метаданные */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          background: '#dbeafe',
                          color: '#1e40af',
                          padding: '4px 12px',
                          borderRadius: '12px',
                          fontSize: '12px',
                          fontWeight: '600',
                        }}
                      >
                        #{p.tag || 'без тега'}
                      </span>
                      <span style={{ fontSize: '12px', color: '#6b7280' }}>Блок {p.blockNumber}</span>
                    </div>

                    {/* Содержимое */}
                    <p
                      style={{
                        margin: '0 0 12px',
                        fontSize: '14px',
                        lineHeight: '1.5',
                        color: '#1f2937',
                        wordBreak: 'break-word',
                      }}
                    >
                      {p.content}
                    </p>

                    {/* Автор и ссылка */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderTop: '1px solid #e5e7eb',
                        paddingTop: '8px',
                        fontSize: '12px',
                        color: '#6b7280',
                      }}
                    >
                      <span>от {short(p.user)}</span>
                      <a
                        href={EXPLORER_TX(p.txHash)}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          color: '#667eea',
                          textDecoration: 'none',
                          fontWeight: '600',
                        }}
                      >
                        🔗 TX
                      </a>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
