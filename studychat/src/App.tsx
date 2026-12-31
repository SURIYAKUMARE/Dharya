import React from 'react';
import { StudyAppProvider, useStudyApp } from './context/StudyAppContext';
import { ToastProvider } from './components/common/Toast';
import { DharyaLoginPage } from './components/auth/DharyaLoginPage';
import { WhatsAppChatView } from './components/chat/WhatsAppChatView';

import {Bookshelf} from './components/study/Bookshelf';
import {LIBRARY_EVENT,openLibrary} from './services/pushChatRoute';

function AppContent() {
  const {isChatAuthenticated,activeTab}=useStudyApp();
  const [chosen,setChosen]=React.useState(false);
  React.useLayoutEffect(()=>{
    const reset=()=>setChosen(false);
    window.addEventListener(LIBRARY_EVENT,reset);
    return ()=>window.removeEventListener(LIBRARY_EVENT,reset);
  },[]);
  React.useEffect(()=>{if(isChatAuthenticated)setChosen(false)},[isChatAuthenticated]);
  if(!isChatAuthenticated){
    if(!chosen)return <Bookshelf onChoose={()=>setChosen(true)}/>;
    return <><button onClick={openLibrary} className="fixed top-[max(16px,env(safe-area-inset-top))] left-4 z-20 text-teal-800 bg-white border border-teal-900/10 rounded-full py-2 px-4 font-semibold">← Library</button><DharyaLoginPage/></>;
  }
  return <WhatsAppChatView initialTab={activeTab==='gallery'||activeTab==='timeline'?activeTab:'chat'}/>;
}
export function App() {
  return (
    <StudyAppProvider>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </StudyAppProvider>
  );
}

export default App;
