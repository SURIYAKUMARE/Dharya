import React, {useState} from 'react';
import {BookOpen, Search, X} from 'lucide-react';
import {LIBRARY_SHELVES} from '../../data/libraryShelves';
import {BookCoverRenderer} from './BookCoverRenderer';

export function Bookshelf({onChoose}:{onChoose:()=>void}){
  const [query,setQuery]=useState('');
  const term=query.trim().toLowerCase();
  const books=LIBRARY_SHELVES.flatMap(s=>s.books).filter(b=>
    [b.title,b.author,b.tag].some(v=>v.toLowerCase().includes(term)));
  return <main className="h-[100dvh] overflow-y-auto bg-[#f9f8f3] text-[#173e38] font-sans">
    <header className="sticky top-0 z-30 bg-[#f9f8f3] border-b border-[#173e38]/10 pt-[max(16px,env(safe-area-inset-top))]">
      <div className="max-w-5xl mx-auto px-5 pb-4">
        <div className="flex items-center gap-2 font-bold text-lg"><BookOpen size={24}/>ENGHUB Library</div>
        <div className="flex items-center gap-3 mt-4 px-4 bg-white rounded-xl border border-[#173e38]/15">
          <Search size={18} aria-hidden="true"/>
          <input aria-label="Find a book" className="flex-1 min-w-0 py-3 text-base outline-none bg-transparent" placeholder="Search titles or authors" value={query} onChange={e=>setQuery(e.target.value)}/>
          {query&&<button type="button" aria-label="Clear search" onClick={()=>setQuery('')}><X size={18}/></button>}
        </div>
      </div>
    </header>
    <section className="max-w-5xl mx-auto p-5 pb-16">
      <div className="flex items-baseline justify-between mb-5"><h1 className="text-2xl font-bold tracking-tight">{term?'Results':'Bookshelf'}</h1><span className="text-xs text-[#54716b]">{books.length} titles</span></div>
      {!books.length&&<p>No matches. Try another title or author.</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
        {books.map(book=><button type="button" key={book.id} aria-label={book.title} className="min-w-0 text-left self-start rounded-md focus-visible:outline-teal-700 active:scale-[.97] transition-transform" onClick={onChoose}>
          <div className="w-full aspect-[3/4] mb-3 drop-shadow-md"><BookCoverRenderer book={book} isHovered={false}/></div>
          <div className="text-sm font-semibold leading-snug line-clamp-2">{book.title}</div>
          <div className="mt-1 text-xs text-[#54716b] truncate">{book.author}</div>
        </button>)}
      </div>
    </section>
  </main>
}
