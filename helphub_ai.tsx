import React, { useState, useEffect, useRef } from 'react';
import { 
  Search, Mic, Paperclip, Image as ImageIcon, FileText, 
  Briefcase, Building, GraduationCap, Plane, Heart, 
  LayoutDashboard, Settings, User, Activity, Shield,
  Send, ChevronRight, Menu, X, CheckCircle, Clock, PieChart, Users, UploadCloud
} from 'lucide-react';
import { initializeApp } from 'firebase/app';
import { 
  getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged 
} from 'firebase/auth';
import { 
  getFirestore, collection, doc, setDoc, onSnapshot, query, addDoc, serverTimestamp, orderBy 
} from 'firebase/firestore';

// --- CONFIGURATION & SETUP ---
const apiKey = ""; // Provided by execution environment
const appId = typeof __app_id !== 'undefined' ? __app_id : 'helphub-ai-app';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {};

let app, auth, db;
try {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
} catch (e) {
  console.error("Firebase init error (might be missing config in dev):", e);
}

// --- GEMINI API INTEGRATION ---
const generateAIResponse = async (prompt, systemInstruction = "") => {
  const defaultInstruction = `You are HELPHUB AI, a world-class personal assistant, career coach, business consultant, and problem-solving companion. 
  Your tone is highly professional, empathetic, and actionable. 
  CRITICAL: When a user asks for a plan, strategy, or steps, you MUST format your response using "STEP X: [Title]" followed by a brief description. 
  Make your answers concise, structured, and easy to read.`;

  const finalInstruction = systemInstruction || defaultInstruction;

  try {
    let retries = 5;
    let delay = 1000;
    while (retries > 0) {
      try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            systemInstruction: { parts: [{ text: finalInstruction }] }
          })
        });
        
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        const data = await response.json();
        return data.candidates?.[0]?.content?.parts?.[0]?.text || "I apologize, but I couldn't process that request right now.";
      } catch (error) {
        retries--;
        if (retries === 0) throw error;
        await new Promise(resolve => setTimeout(resolve, delay));
        delay *= 2;
      }
    }
  } catch (error) {
    console.error("AI Generation Error:", error);
    return "I am currently experiencing high network traffic. Please try asking again in a moment.";
  }
};

// --- UTILITY COMPONENTS ---
const GlassCard = ({ children, className = "" }) => (
  <div className={`bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl ${className}`}>
    {children}
  </div>
);

const formatMessage = (text) => {
  // Simple parser to make STEPs look like action items and bold text
  const parts = text.split(/(STEP \d+:)/g);
  
  if (parts.length === 1) {
    // No steps found, just format bolding
    return <div dangerouslySetInnerHTML={{ __html: text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br/>') }} />;
  }

  return (
    <div className="space-y-4">
      {parts.map((part, index) => {
        if (part.match(/STEP \d+:/)) {
          return (
            <div key={index} className="flex items-center gap-3 mt-4 text-blue-400 font-bold">
              <CheckCircle size={20} className="flex-shrink-0" />
              <span>{part}</span>
            </div>
          );
        }
        if (part.trim() !== '') {
          return (
            <div key={index} className="pl-8 text-gray-300" dangerouslySetInnerHTML={{ __html: part.replace(/\*\*(.*?)\*\*/g, '<span class="text-white font-semibold">$1</span>').replace(/\n/g, '<br/>') }} />
          );
        }
        return null;
      })}
    </div>
  );
};

// --- MAIN APPLICATION COMPONENT ---
export default function HelpHubApp() {
  const [user, setUser] = useState(null);
  const [currentView, setCurrentView] = useState('landing'); // landing, dashboard, chat, admin
  const [activeModule, setActiveModule] = useState('Personal Help');
  const [queryInput, setQueryInput] = useState("");
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  
  // Chat State
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const chatEndRef = useRef(null);

  // --- FIREBASE AUTHENTICATION ---
  useEffect(() => {
    if (!auth) return;
    const initAuth = async () => {
      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        } else {
          await signInAnonymously(auth);
        }
      } catch (err) {
        console.error("Auth error:", err);
      }
    };
    initAuth();
    const unsubscribe = onAuthStateChanged(auth, setUser);
    return () => unsubscribe();
  }, []);

  // --- FIREBASE DATA SYNC ---
  useEffect(() => {
    if (!user || !db) return;

    // Load recent conversations
    const convRef = collection(db, 'artifacts', appId, 'users', user.uid, 'conversations');
    const unsubscribe = onSnapshot(convRef, (snapshot) => {
      const loadedMessages = [];
      snapshot.forEach(doc => {
        loadedMessages.push({ id: doc.id, ...doc.data() });
      });
      // Sort in memory (Rule 2: No complex queries)
      loadedMessages.sort((a, b) => (a.timestamp?.toMillis() || 0) - (b.timestamp?.toMillis() || 0));
      if (loadedMessages.length > 0) {
        setMessages(loadedMessages);
      }
    }, (error) => console.error("Firestore sync error:", error));

    return () => unsubscribe();
  }, [user]);

  const scrollToBottom = () => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isLoading]);

  // --- ACTIONS ---
  const handleSearchSubmit = async (e) => {
    e?.preventDefault();
    if (!queryInput.trim()) return;

    const userMsgText = queryInput;
    setQueryInput("");
    setCurrentView('chat');
    
    const userMessage = { role: 'user', content: userMsgText, timestamp: new Date() };
    
    // Optimistic UI update
    setMessages(prev => [...prev, userMessage]);
    
    // Save to Firestore if available
    if (user && db) {
      try {
        await addDoc(collection(db, 'artifacts', appId, 'users', user.uid, 'conversations'), {
          role: 'user',
          content: userMsgText,
          timestamp: serverTimestamp()
        });
      } catch (err) { console.error("Save error:", err); }
    }

    setIsLoading(true);

    // Call AI
    const systemContext = `You are acting within the ${activeModule} module of HelpHub AI. Respond accordingly.`;
    const aiResponseText = await generateAIResponse(userMsgText, systemContext);

    const aiMessage = { role: 'ai', content: aiResponseText, timestamp: new Date() };
    
    setMessages(prev => [...prev, aiMessage]);
    setIsLoading(false);

    if (user && db) {
      try {
        await addDoc(collection(db, 'artifacts', appId, 'users', user.uid, 'conversations'), {
          role: 'ai',
          content: aiResponseText,
          timestamp: serverTimestamp()
        });
      } catch (err) { console.error("Save error:", err); }
    }
  };

  const startModule = (moduleName) => {
    setActiveModule(moduleName);
    setCurrentView('dashboard');
  };

  // --- RENDERERS ---

  const renderLanding = () => (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 relative overflow-hidden">
      {/* Background Glows */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-blue-500/20 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-purple-500/20 rounded-full blur-[120px] pointer-events-none" />
      
      <div className="z-10 w-full max-w-4xl flex flex-col items-center text-center space-y-10 animate-fade-in">
        <div className="space-y-4">
          <h1 className="text-5xl md:text-7xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-white to-purple-400">
            HELPHUB AI
          </h1>
          <p className="text-xl md:text-2xl text-gray-400 font-light">
            What do you need help with today?
          </p>
        </div>

        {/* The Omnibox */}
        <form onSubmit={handleSearchSubmit} className="w-full relative group">
          <div className="absolute inset-0 bg-gradient-to-r from-blue-500 to-purple-500 rounded-3xl blur-md opacity-25 group-hover:opacity-40 transition duration-500"></div>
          <div className="relative bg-slate-900/80 backdrop-blur-xl border border-white/10 rounded-3xl p-2 flex items-center shadow-2xl">
            <Search className="text-gray-400 ml-4 mr-2 flex-shrink-0" size={24} />
            <input 
              type="text" 
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Ask anything, generate documents, get advice..." 
              className="flex-1 bg-transparent border-none outline-none text-white text-lg px-2 py-4 placeholder-gray-500"
            />
            <div className="flex items-center gap-2 pr-2">
              <button type="button" className="p-3 hover:bg-white/10 rounded-xl transition text-gray-400 hover:text-white"><Mic size={20} /></button>
              <button type="button" className="p-3 hover:bg-white/10 rounded-xl transition text-gray-400 hover:text-white"><Paperclip size={20} /></button>
              <button type="button" className="p-3 hover:bg-white/10 rounded-xl transition text-gray-400 hover:text-white"><ImageIcon size={20} /></button>
              <button type="submit" className="bg-blue-500 hover:bg-blue-600 text-white p-3 rounded-xl transition shadow-lg shadow-blue-500/30">
                <Send size={20} />
              </button>
            </div>
          </div>
        </form>

        {/* Popular Categories */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 w-full mt-12">
          {[
            { name: "Jobs & Careers", icon: Briefcase, color: "text-blue-400", bg: "bg-blue-400/10" },
            { name: "Business Setup", icon: Building, color: "text-amber-400", bg: "bg-amber-400/10" },
            { name: "Education", icon: GraduationCap, color: "text-green-400", bg: "bg-green-400/10" },
            { name: "Immigration", icon: Plane, color: "text-purple-400", bg: "bg-purple-400/10" }
          ].map((cat, idx) => (
            <button 
              key={idx} 
              onClick={() => startModule(cat.name)}
              className="flex flex-col items-center justify-center p-6 bg-white/5 border border-white/5 hover:border-white/20 hover:bg-white/10 rounded-2xl transition-all duration-300 group"
            >
              <div className={`p-4 rounded-full ${cat.bg} ${cat.color} mb-3 group-hover:scale-110 transition-transform`}>
                <cat.icon size={28} />
              </div>
              <span className="text-gray-300 font-medium">{cat.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const renderSidebar = () => (
    <div className={`${isSidebarOpen ? 'w-72' : 'w-20'} flex-shrink-0 bg-slate-950 border-r border-white/10 flex flex-col transition-all duration-300 z-20 h-screen sticky top-0`}>
      <div className="p-6 flex items-center justify-between">
        {isSidebarOpen && <span className="font-bold text-xl tracking-wider text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-purple-400">HELPHUB</span>}
        <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className="text-gray-400 hover:text-white">
          <Menu size={24} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto py-4 px-3 space-y-2">
        {[
          { id: 'chat', label: 'New Chat', icon: Send },
          { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
          { id: 'career', label: 'Career Coach', icon: Briefcase },
          { id: 'business', label: 'Business Advisor', icon: Building },
          { id: 'docs', label: 'Doc Generator', icon: FileText },
          { id: 'admin', label: 'Super Admin', icon: Shield },
        ].map(item => (
          <button
            key={item.id}
            onClick={() => {
              setCurrentView(item.id === 'career' || item.id === 'business' || item.id === 'docs' ? 'chat' : item.id);
              if (item.id === 'career') setActiveModule('Jobs & Careers');
              if (item.id === 'business') setActiveModule('Business Setup');
              if (item.id === 'docs') setActiveModule('Document Generator');
            }}
            className={`w-full flex items-center ${isSidebarOpen ? 'justify-start px-4' : 'justify-center'} py-3 rounded-xl transition-all ${
              (currentView === item.id || (currentView === 'chat' && ['career','business','docs'].includes(item.id) && activeModule.includes(item.label.split(' ')[0]))) 
                ? 'bg-blue-500/20 text-blue-400' 
                : 'text-gray-400 hover:bg-white/5 hover:text-white'
            }`}
          >
            <item.icon size={20} className={isSidebarOpen ? 'mr-3' : ''} />
            {isSidebarOpen && <span className="font-medium">{item.label}</span>}
          </button>
        ))}
      </div>

      <div className="p-4 border-t border-white/10">
        <button className="w-full flex items-center justify-center lg:justify-start p-2 text-gray-400 hover:text-white transition">
          <User size={20} className={isSidebarOpen ? 'mr-3' : ''} />
          {isSidebarOpen && <div className="text-left flex-1">
            <div className="text-sm font-medium text-white">Guest User</div>
            <div className="text-xs text-gray-500">Free Plan</div>
          </div>}
        </button>
      </div>
    </div>
  );

  const renderDashboard = () => (
    <div className="flex-1 p-8 overflow-y-auto">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="flex justify-between items-end">
          <div>
            <h2 className="text-3xl font-bold text-white mb-2">Welcome Back.</h2>
            <p className="text-gray-400">Here is your customized progress and action plans.</p>
          </div>
          <button onClick={() => setCurrentView('chat')} className="bg-blue-500 hover:bg-blue-600 text-white px-6 py-2 rounded-xl transition font-medium flex items-center gap-2 shadow-lg shadow-blue-500/20">
            Ask AI <ChevronRight size={18} />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <GlassCard className="p-6">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-semibold text-white flex items-center gap-2"><Clock size={20} className="text-amber-400"/> Recent Activity</h3>
            </div>
            <div className="space-y-4">
              <div className="bg-slate-800/50 p-3 rounded-lg border border-white/5">
                <div className="text-sm font-medium text-white mb-1">Resume Tailoring for Tech Corp</div>
                <div className="text-xs text-gray-400">Completed 2 hours ago</div>
              </div>
              <div className="bg-slate-800/50 p-3 rounded-lg border border-white/5">
                <div className="text-sm font-medium text-white mb-1">LLC Registration Steps</div>
                <div className="text-xs text-gray-400">Viewed yesterday</div>
              </div>
            </div>
          </GlassCard>

          <GlassCard className="p-6 md:col-span-2">
            <h3 className="text-lg font-semibold text-white mb-4 flex items-center gap-2"><Activity size={20} className="text-green-400"/> Smart Action Plans</h3>
            <div className="space-y-3">
              {[
                { title: "Prepare for Google Interview", progress: 60, next: "Mock Interview Practice" },
                { title: "Setup Freelance Business", progress: 25, next: "Register Domain Name" }
              ].map((plan, i) => (
                <div key={i} className="flex flex-col bg-slate-800/50 p-4 rounded-xl border border-white/5">
                  <div className="flex justify-between items-center mb-2">
                    <span className="font-medium text-white">{plan.title}</span>
                    <span className="text-sm text-blue-400">{plan.progress}%</span>
                  </div>
                  <div className="w-full bg-slate-700 rounded-full h-2 mb-3">
                    <div className="bg-gradient-to-r from-blue-500 to-purple-500 h-2 rounded-full" style={{ width: `${plan.progress}%` }}></div>
                  </div>
                  <div className="text-sm text-gray-400 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-amber-400"></span> Next Step: {plan.next}
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      </div>
    </div>
  );

  const renderChat = () => (
    <div className="flex-1 flex flex-col h-screen relative bg-slate-900">
      {/* Module Header */}
      <div className="h-16 border-b border-white/10 bg-slate-950/50 backdrop-blur-md flex items-center px-6 justify-between absolute top-0 w-full z-10">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-purple-500 flex items-center justify-center shadow-lg shadow-blue-500/20">
            <Search size={16} className="text-white" />
          </div>
          <div>
            <h2 className="text-white font-medium">{activeModule} Assistant</h2>
            <p className="text-xs text-gray-400">Powered by HelpHub AI</p>
          </div>
        </div>
      </div>

      {/* Chat Area */}
      <div className="flex-1 overflow-y-auto p-6 pt-24 pb-32 scroll-smooth">
        <div className="max-w-4xl mx-auto space-y-6">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center mt-20 opacity-50">
              <div className="w-16 h-16 bg-blue-500/20 rounded-2xl flex items-center justify-center mb-4">
                <Search className="text-blue-400" size={32} />
              </div>
              <h3 className="text-xl text-white font-medium mb-2">Start a conversation</h3>
              <p className="text-gray-400 max-w-md">Ask me to analyze your resume, create a business plan, or help with personal goals. I'll provide actionable steps.</p>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-2xl p-5 shadow-lg ${
                  msg.role === 'user' 
                    ? 'bg-blue-600 text-white rounded-br-sm' 
                    : 'bg-slate-800 border border-white/5 text-gray-200 rounded-bl-sm'
                }`}>
                  {msg.role === 'user' ? (
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                  ) : (
                    formatMessage(msg.content)
                  )}
                </div>
              </div>
            ))
          )}
          {isLoading && (
            <div className="flex justify-start">
              <div className="bg-slate-800 border border-white/5 rounded-2xl rounded-bl-sm p-5 flex items-center gap-2">
                <div className="w-2 h-2 bg-blue-400 rounded-full animate-bounce"></div>
                <div className="w-2 h-2 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></div>
                <div className="w-2 h-2 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '0.4s' }}></div>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>
      </div>

      {/* Input Area */}
      <div className="absolute bottom-0 w-full p-6 bg-gradient-to-t from-slate-950 via-slate-900 to-transparent">
        <div className="max-w-4xl mx-auto">
          <form onSubmit={handleSearchSubmit} className="relative bg-slate-800/80 backdrop-blur-xl border border-white/10 rounded-2xl p-2 flex items-center shadow-2xl">
            <button type="button" className="p-3 text-gray-400 hover:text-white transition"><UploadCloud size={20} /></button>
            <input 
              type="text" 
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Type your message..." 
              className="flex-1 bg-transparent border-none outline-none text-white px-2 py-3 placeholder-gray-500"
            />
            <button 
              type="submit" 
              disabled={!queryInput.trim() || isLoading}
              className={`p-3 rounded-xl transition ${queryInput.trim() && !isLoading ? 'bg-blue-500 hover:bg-blue-600 text-white shadow-lg shadow-blue-500/30' : 'bg-slate-700 text-gray-500 cursor-not-allowed'}`}
            >
              <Send size={18} />
            </button>
          </form>
          <div className="text-center mt-2 text-xs text-gray-500">HelpHub AI can make mistakes. Consider verifying important information.</div>
        </div>
      </div>
    </div>
  );

  const renderAdmin = () => (
    <div className="flex-1 p-8 overflow-y-auto">
      <div className="max-w-7xl mx-auto space-y-8">
        <div>
          <h2 className="text-3xl font-bold text-white mb-2">Super Admin Dashboard</h2>
          <p className="text-gray-400">Platform overview and analytics.</p>
        </div>

        {/* Top Stats */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[
            { label: "Total Users", value: "124,592", icon: Users, color: "text-blue-400" },
            { label: "Active Sessions", value: "8,941", icon: Activity, color: "text-green-400" },
            { label: "AI Queries Today", value: "342K", icon: PieChart, color: "text-purple-400" },
            { label: "MRR", value: "$412,050", icon: LayoutDashboard, color: "text-amber-400" }
          ].map((stat, i) => (
            <GlassCard key={i} className="p-5 flex flex-col justify-between h-32">
              <div className="flex justify-between items-start">
                <span className="text-gray-400 font-medium">{stat.label}</span>
                <stat.icon size={20} className={stat.color} />
              </div>
              <div className="text-3xl font-bold text-white">{stat.value}</div>
            </GlassCard>
          ))}
        </div>

        {/* Charts/Tables Area */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <GlassCard className="p-6 col-span-2">
            <h3 className="text-lg font-semibold text-white mb-6">Recent User Activity</h3>
            <div className="space-y-4">
              {[
                { user: "john.doe@email.com", action: "Generated Business Plan", time: "2 mins ago", status: "Success" },
                { user: "sarah.m@company.co", action: "Resume Optimization", time: "5 mins ago", status: "Success" },
                { user: "anon_8492", action: "Visa Information Query", time: "12 mins ago", status: "Processing" },
                { user: "mike.r@startup.io", action: "Created Action Plan", time: "18 mins ago", status: "Success" }
              ].map((row, i) => (
                <div key={i} className="flex justify-between items-center p-3 hover:bg-white/5 rounded-lg border-b border-white/5 last:border-0 transition">
                  <div className="flex flex-col">
                    <span className="text-white font-medium">{row.user}</span>
                    <span className="text-sm text-gray-400">{row.action}</span>
                  </div>
                  <div className="flex flex-col items-end">
                    <span className="text-xs text-gray-500 mb-1">{row.time}</span>
                    <span className={`text-xs px-2 py-1 rounded-full ${row.status === 'Success' ? 'bg-green-500/20 text-green-400' : 'bg-amber-500/20 text-amber-400'}`}>
                      {row.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="p-6">
            <h3 className="text-lg font-semibold text-white mb-6">System Health</h3>
            <div className="space-y-6">
              <div>
                <div className="flex justify-between text-sm mb-2">
                  <span className="text-gray-300">API Latency</span>
                  <span className="text-green-400">240ms</span>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-1.5"><div className="bg-green-500 h-1.5 rounded-full" style={{ width: '25%' }}></div></div>
              </div>
              <div>
                <div className="flex justify-between text-sm mb-2">
                  <span className="text-gray-300">Server Load</span>
                  <span className="text-amber-400">68%</span>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-1.5"><div className="bg-amber-500 h-1.5 rounded-full" style={{ width: '68%' }}></div></div>
              </div>
              <div>
                <div className="flex justify-between text-sm mb-2">
                  <span className="text-gray-300">Storage Usage</span>
                  <span className="text-blue-400">42%</span>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-1.5"><div className="bg-blue-500 h-1.5 rounded-full" style={{ width: '42%' }}></div></div>
              </div>
            </div>
          </GlassCard>
        </div>
      </div>
    </div>
  );

  return (
    <div className="font-sans bg-slate-950 text-slate-50 min-h-screen flex selection:bg-blue-500/30">
      {/* Navigation Layer */}
      {currentView !== 'landing' && renderSidebar()}

      {/* Main Content Layer */}
      <main className="flex-1 flex flex-col relative w-full">
        {currentView === 'landing' && renderLanding()}
        {currentView === 'dashboard' && renderDashboard()}
        {currentView === 'chat' && renderChat()}
        {currentView === 'admin' && renderAdmin()}
      </main>
    </div>
  );
}