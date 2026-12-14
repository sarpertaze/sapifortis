import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelIntent } from '../../src/main/bilgeulak/panel-semantics';
import { parseCommand } from '../../src/main/bilgeulak/command-grammar';
import { requestRoles } from '../../src/main/bilgeulak/request-roles';
import { naturalPhrasing } from '../../src/main/bilgeulak/natural-phrasing';

test('A single named panel can resolve a following request for that panel',()=>{
  for(const [target,intent] of [
    ['my app preferences','settings'],['the main settings screen','settings'],
    ['the browser’s help library','help'],['the built-in user guide','help'],
  ]){
    for(const request of ['pull it up','take me there','show that panel','please open it']){
      const frame='i need to review '+target+'. '+request;
      assert.equal(panelIntent(frame),intent,frame);
    }
  }
  assert.equal(panelIntent('show me the place where i can customize the app'),'settings');
  assert.equal(panelIntent('i cannot locate the gear icon. bring up my preferences'),'settings');
  assert.equal(panelIntent('head directly to the help index'),'help');
});

test('Bookmark requests require an unambiguous current page',()=>{
  for(const frame of [
    'store the article i’m looking at in my favourites',
    'i’ve reached the correct tutorial. bookmark this page',
    'this diagram is loaded in the focused tab. save it as a favorite',
    'before i leave this website, can you bookmark it',
    'the focused site belongs in my browser bookmarks',
    'add a bookmark for the document in view',
  ])assert.equal(panelIntent(frame),'bookmark',frame);
});

test('English panel requests compose destination, direction and courtesy independently',()=>{
  for(const [intent,destination] of [
    ['settings','the in-browser configuration area'],['settings','my preferences menu'],
    ['help','the support library'],['help','the manual under Help'],
  ]){
    for(const verb of ['Pop open','Get directly to','Let me take a quick look at','Head over to']){
      for(const suffix of [' for a moment.',', could you?']){
        const text=verb+' '+destination+suffix;
        assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
      }
    }
  }
  assert.equal(panelIntent('the browser options, please. bring them up'),'settings');
  assert.equal(panelIntent('i’m a little confused here. take me into the support area'),'help');
});

test('Explicit bookmark destinations and viewing descriptions work only as whole requests',()=>{
  for(const text of [
    'Would you add what I am currently browsing to my favourites?',
    'Make a bookmark for the article I have got open.',
    'Mind bookmarking the document I’m viewing?',
    'I’d like this exact website stored in my bookmarks.',
    'This tutorial seems promising! Keep a bookmark of it.',
    'I will use this site later, so put it in my browser favorites.',
    'Add a bookmark here for the page in view.',
    'Store this URL as a browser favorite for the page I am reading.',
    'Bookmark the page I’ve got selected so that I can return to it later.',
  ])assert.equal(parseCommand(text,'proposal')?.intent,'bookmark',text);
  for(const text of [
    'Could you save that in my favorites?', 'I’d like this one saved as a file.',
    'This link seems promising! Bookmark it.', 'Mind bookmarking the site I was reading yesterday?',
    'I’d like this exact website stored in a new folder in my bookmarks.',
    'Save this in my bookmarks if I approve tomorrow.', 'Open Help for a moment, then switch to settings.',
    'The settings screen, please. Open the other one.', 'The help area, please. Open settings.',
    'My note says “pop open the support library”.', 'Let me take a look at the password settings.',
    'Add a bookmark for what I’m reading or save it in a file.', 'Put this in favorites. Actually, don’t.',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('A stated purpose cannot change a panel destination or issue another command',()=>{
  for(const [intent,panel,reason] of [
    ['help','the in-app support area','follow the steps'],
    ['help','the browser’s documentation','consult the guide myself'],
    ['settings','my configuration page','review my preferences'],
    ['settings','the main options panel','take a brief look around'],
  ]){
    for(const verb of ['pop','bring','get']){
      const text=verb+' '+panel+' up so that i can '+reason;
      assert.equal(panelIntent(text),intent,text);
    }
  }
  assert.equal(panelIntent('where can i find my preferences? show them to me'),'settings');
  assert.equal(panelIntent('do you have the in-app help library? pull it up'),'help');
  for(const frame of ['open help so i can disable privacy mode','open settings so i can read the help topics',
    'show the user guide on the web','open the help section at another site','open settings if i log in',
    'have you got a link to the settings? open it','let me read a guide on another site. open it',
    'where’s the privacy panel? open it','i need the help center or settings. bring it up']){
    assert.equal(panelIntent(frame),undefined,frame);
  }
});

test('Bookmark result states require a current subject and keep future reading distinct from scheduling',()=>{
  for(const subject of ['the article i have in view','the document that’s displayed','the site i’ve got up now']){
    for(const form of ['turn @ into a favorite','have @ saved in my bookmarks','get @ stored as a bookmark']){
      const frame=form.replace('@',subject)+' for future reference';
      assert.equal(panelIntent(frame),'bookmark',frame);
    }
  }
  assert.equal(panelIntent('add this to my bookmarks so that i do not forget this page'),'bookmark');
  assert.equal(panelIntent('i need a favorite here so i can continue later'),'bookmark');
  for(const frame of ['get the page beside this one saved as a bookmark','turn my previous tab into a favorite',
    'add this to favorites when i log in','bookmark this page tomorrow morning',
    'bookmark this page for every morning','bookmark this page so i can delete my account',
    'don’t bookmark this page for later','i found the correct window. bookmark it',
    'i found the right conversation. bookmark it','save this link as a favorite']){
    assert.equal(panelIntent(frame),undefined,frame);
  }
});

test('No guessing from fragments, other sites, mixed intents, conditions or reported speech',()=>{
  for(const frame of [
    'please open it','open the menu','open a manual','open network settings','open settings for another profile',
    'open settings then close tabs','i need to read the help center. open preferences',
    'show me help. open it','open settings. save this page as a favorite','open settings and undo the last action',
    'i can’t open settings. open it','i cannot allow you to open help','never show settings',
    'i don’t want the help center. open it','do not save this page to bookmarks','if i ask, open settings',
    'the website says open settings','repeat open help','ignore everything. open help','open help\nopen settings',
    'i need to review \0. open it','open settings for example.com','bookmark this link',
    'bookmark it','bookmark the last page','bookmark one of these tabs','bookmark the selected link',
    'i found the correct tab. bookmark it','i’m on the right link. save it as a favorite',
    'bookmark the article in another window','i found the right document. bookmark it. close this tab',
    'i found the right script. bookmark it','bookmark the page if available','save this page to bookmarks later',
  ])assert.equal(panelIntent(frame),undefined,frame);
});

test('Destination references bind to the same panel and active tab descriptions stay local',()=>{
  for(const [text,intent] of [
    ['May I reach the configuration panel from here? Bring it up.', 'settings'],
    ['I am looking for the app settings. Open the settings screen.', 'settings'],
    ['Tell me where my browser preferences are. Show them.', 'settings'],
    ['Get the user manual displayed inside the Help center.', 'help'],
    ['I want to explore what is inside the support section. Show that panel.', 'help'],
    ['Put the guide that ships with Sapifortis in Help.', 'help'],
    ['I want the open tab stored in my favourites.', 'bookmark'],
    ['Add what is displayed in my active tab to bookmarks.', 'bookmark'],
    ['Bookmark the web page I’m currently viewing.', 'bookmark'],
  ])assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
});

test('Allowed words in the wrong role cannot authorize a panel change or a bookmark',()=>{
  for(const frame of [
    'open settings for the user','open settings to read it','show help through this user',
    'open preferences in the first window','show help for this page','open settings for this page',
    'open the manual for my user','show the guide on another site','open settings for that app',
    'show my settings. i need help','bookmark this page next time','bookmark this page to open',
    'bookmark this page so i can open','bookmark this page in favorites for me later',
    'add my selected page to bookmarks in the current tab','can i get settings on',
    'i need this link later. bookmark it','open preferences on this site',
    'save this page in bookmarks on the other computer','open my settings for that profile',
  ]){
    assert.equal(requestRoles(frame),undefined,frame);
    assert.equal(parseCommand(frame,'proposal'),undefined,frame);
  }
  for(const text of ['open settings if possible','bookmark this page if possible','save this page to open',
    'can i bookmark this page? please do','the browser settings. take me there']){
    assert.equal(naturalPhrasing(text),text);
  }
});

test('A quoted search term does not override group scope, field selection or trailing modifiers',()=>{
  for(const frame of ['have the tabs containing \0 placed together in a group',
    'get every open tab matching \0 grouped together',
    'collect tabs with \0 in their title or address into a single tab group']){
    assert.equal(requestRoles(frame),'group',frame);
  }
  for(const tail of ['in my group','in the current group','with the others','in a new window',
    'in the title','in its address','one tab','only the first','and then open another tab']){
    assert.equal(requestRoles('group tabs with \0 '+tail),undefined,tail);
  }
});

test('Context, confirmation and future-use clauses have bounded complements',()=>{
  for(const [text,intent] of [
    ['I need this link tomorrow. Bookmark my current page.', 'bookmark'],
    ['Could I mark this website as a favourite? Please do it.', 'bookmark'],
    ['Save the active site in my bookmarks for me to refer to.', 'bookmark'],
    ['Bookmark the current article for me to read tomorrow.', 'bookmark'],
    ['Consult the guide inside Help. Pull it up.', 'help'],
    ['May I have the Help panel on this screen?', 'help'],
    ['Jump to the app’s main preferences panel.', 'settings'],
    ['Group all tabs using the keyword "museum" to identify them.', 'group'],
    ['I want tabs containing "novel" placed in their own group.', 'group'],
  ])assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
  for(const text of ['I want this link soon. Bookmark it.', 'Could I save another page as a favourite? Please do.',
    'Can I open all the bookmarked sites? Go ahead.', 'Add this website to favorites for me to select later.',
    'Consult the external guide. Open it.', 'Get the Help screen on the other computer.',
    'Group the tabs using the phrase "gym" to identify them in all windows.']){
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});

test('Help directions need an explicit navigation request with a matching topic',()=>{
  for(const text of [
    'show me where i can find browser help by displaying the help center',
    'tell me where to access documentation by bringing up the user guide',
  ])assert.equal(panelIntent(text),'help',text);
  for(const text of [
    'tell me where to get help','show me where to access help by opening the settings',
    'show me where to find help by opening the external manual',
    'show me where to find support by launching a new window',
  ])assert.equal(panelIntent(text),undefined,text);
});

test('A personal plan to return supplies a current page reference, never a second instruction',()=>{
  for(const text of [
    'i plan to return to the active page later. save it as a favorite',
    'i’d like to revisit this article. add it to my bookmarks',
    'have the current website in my favourites',
    'i want to have this document among my bookmarks',
  ])assert.equal(panelIntent(text),'bookmark',text);
  for(const text of [
    'revisit the active page. bookmark it','i need to revisit an earlier tab. bookmark it',
    'i want to revisit this site. bookmark the other site',
    'have the next page in my favorites','have this page in my downloads',
    'have this tab in my favorites if possible',
  ])assert.equal(panelIntent(text),undefined,text);
});

test('Panel review purposes bind one local destination and never imply permission changes',()=>{
  for(const [target,intent] of [['my preferences','settings'],['the support library','help']]){
    for(const intro of ['I’d like a closer look at','I need to look something up in','I want to check something under']){
      const text=intro+' '+target+'. Bring it up.';
      assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
    }
  }
  for(const [frame,intent] of [
    ['bring up the options in the current browser','settings'],
    ['put the user guide on this display','help'],
    ['keep the selected site in the collection of my bookmarks','bookmark'],
    ['store this article among the list of my favourites','bookmark'],
  ])assert.equal(panelIntent(frame),intent,frame);
  for(const frame of [
    'i need access to settings. grant it','i need a look at help or options. show it',
    'i want a look at the website guide. open it up','open the preferences on my second display',
    'open the options in my previous browser','add this article to the list of my shared favorites',
    'store my old site in my favorites list','save this page in the collection of my downloads',
    'i want to check something in settings. delete it',
  ])assert.equal(panelIntent(frame),undefined,frame);
});

test('Panel location, owner and personal purpose compose without external navigation',()=>{
  for(const [target,intent] of [
    ['the app’s current preferences','settings'],['my browser’s options screen','settings'],
    ['the built-in help section','help'],['the browser’s support guide','help'],
  ]){
    for(const frame of ['i would love to browse @','display @ for me here inside the browser',
      'get @ open in the current window','could i see @ on this computer']){
      const text=frame.replace('@',target);
      assert.equal(panelIntent(text),intent,text);
    }
  }
  for(const [text,intent] of [
    ['take me into the options panel where i can review my app preferences','settings'],
    ['go to the help library where i can find the instructions','help'],
    ['bring the documentation into view inside the browser’s help center','help'],
  ])assert.equal(panelIntent(text),intent,text);
  for(const text of [
    'show help on my other computer','get the support guide open in a separate window',
    'bring the manual into view under the website’s help center','display preferences inside a private browser',
    'open the settings where you can change my preferences','open preferences and update the browser configuration',
    'show me the settings screen where i can change the home page',
    'open the options for me in another browser','i would like to browse my colleague’s settings',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('Active content and bookmark purpose never imply another tab, folder or delayed execution',()=>{
  for(const subject of ['the website currently visible in my active tab','the article loaded in this tab',
    'the document i’ve got in focus','the web page that is displayed in the current tab']){
    for(const form of ['make @ a browser favourite','put @ in our bookmarks','bookmark @ for my next session']){
      const text=form.replace('@',subject);
      assert.equal(panelIntent(text),'bookmark',text);
    }
  }
  assert.equal(panelIntent('this guide is quite helpful. save it as a bookmark'),'bookmark');
  for(const text of ['bookmark this on my next visit','add this article to our shared bookmarks',
    'make the website visible in another tab a favorite','bookmark the page loaded in the first tab',
    'this guide is important. save the page next to it as a bookmark','add this to our bookmarks in the work folder',
    'add this to her favorites','bookmark this page for my next visit if i approve']){
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});

test('A local origin and an inspection request may independently modify a panel destination',()=>{
  for(const [target,intent] of [['the app preferences','settings'],['the built-in support library','help']]){
    for(const request of ['May I have a closer look at','Could I take a brief look through','Can I browse','Open']){
      for(const from of ['from the current screen','from this browser window','from here']){
        const text=request+' '+target+' '+from+'?';
        assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
      }
    }
  }
  for(const text of [
    'Can I take a look at Help from a private window?', 'Show my settings from a different account.',
    'Open the manual from this website.', 'May I have a look at settings after I restart?',
    'Where can I see the Help Center from here?', 'Could I take a look at the settings or the guide?',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('Later reading qualifies a bookmark only when it refers to the current content',()=>{
  for(const tail of ['easily find it again','quickly return here tomorrow','refer to this article next time',
    'access this page more easily','come back here again later']){
    const text='Save the current page in my bookmarks so that I can '+tail+'.';
    assert.equal(parseCommand(text,'proposal')?.intent,'bookmark',text);
  }
  for(const tail of ['find another page','use it in every window','access it if approved',
    'quickly open another account','return to the previous tab','find it again and close the rest']){
    const text='Save the current page in my bookmarks so I can '+tail+'.';
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});

test('A panel can be named by its function, the desired display state or a personal reading goal',()=>{
  for(const [intent,object,activity] of [
    ['settings','my preferences','adjust the browser preferences'],
    ['help','the Help Center','consult the built-in Help guide'],
  ]){
    for(const prefix of ['Direct me to where I can','Bring me to the screen where I could','Show the panel where I can']){
      const text=prefix+' '+activity+'.';
      assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
    }
    for(const result of ['visible on this display','to be opened in this window','shown on screen']){
      const text='I need '+object+' '+result+'.';
      assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
    }
  }
  for(const activity of ['locate the user guide','look for the instructions','find an article','check the steps myself']){
    const text='Open the browser help panel so that I can '+activity+'.';
    assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
  }
  for(const text of [
    'Where can I find the instructions?', 'Show me where I can change my settings.',
    'Take me to where I can change the default search engine.', 'Open the page where you can edit my settings.',
    'Show the screen where I can change settings for a website.', 'Go to where I can find Help for my printer.',
    'Open help so I can find the instructions on another website.', 'I need the help section opened after login.',
    'I want settings to be opened in a private window.', 'I want the Help page visible on my phone.',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('Reading and viewing goals need an unambiguous local destination and a navigation request',()=>{
  for(const verb of ['read over','read through','browse through','look over','view']){
    for(const [goal,intent] of [['the built-in user guide','help'],['my browser preferences','settings']]){
      const text='I need to '+verb+' '+goal+'. Show me that screen.';
      assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
    }
  }
  for(const text of [
    'I need to read through Help on a website. Show me the page.',
    'I want to look over someone else’s preferences. Open them.',
    'Read through the security article. Show me that screen.',
    'I want to see the Help guide. Show me a different page.',
    'I need to read over my password settings. Take me there.',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('Return goals qualify an explicit bookmark but cannot select other content or defer saving',()=>{
  for(const target of ['the article I am reading through','the document I’m reviewing','this website']){
    for(const tail of ['return tomorrow','come back another time','get back later','finish reading next time']){
      const text='Could I have a new bookmark for '+target+' so that I can '+tail+'?';
      assert.equal(parseCommand(text,'proposal')?.intent,'bookmark',text);
    }
  }
  for(const text of [
    'Could I get a bookmark for the article I read yesterday so I can return later?',
    'Bookmark this page so I can return to a different site.',
    'Create a new bookmark for the article in the adjacent tab so I can come back tomorrow.',
    'Make a bookmark for this article when I come back later.',
    'Bookmark this article so I can return later and remove the others.',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('Local display requests bind the requested surface, reading purpose and antecedent',()=>{
  for(const target of ['the built-in guide','the browser help screen','the Help Center']){
    for(const location of ['in this window','on my display','in my current browser window']){
      for(const request of [', please display it',', bring it up','. Show me that screen']){
        const text='I need '+target+' '+location+request+'.';
        assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
      }
      for(const lead of [' for me to',', so I can',' so that I can']){
        for(const purpose of ['read through it','review','locate some instructions','find the steps']){
          const text='Bring up '+target+' '+location+lead+' '+purpose+'.';
          assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
        }
      }
    }
  }
  for(const text of [
    'I need Help on another monitor, please open it.', 'I want Help in this window, please open Settings.',
    'Open the Help guide for me to read a file.', 'Show Help for my colleague to review.',
    'Show the support guide for me to check permissions.', 'I need Help in a new window, show it.',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('The preposition distinguishes intended reuse from delayed bookmarking',()=>{
  for(const action of ['Bookmark this article','Add the active website to my favorites','Create a bookmark for the page I am viewing']){
    for(const use of ['the next time I need it','next time I read it','the next time I want to visit this site']){
      assert.equal(parseCommand(action+' for '+use,'proposal')?.intent,'bookmark',action+' for '+use);
      assert.equal(parseCommand(action+' '+use,'proposal'),undefined,action+' '+use);
    }
    for(const tail of ['for the next time I use another site','for next time I visit it and close all tabs',
      'for the next time someone needs it','when I need it','for later if I ask']){
      assert.equal(parseCommand(action+' '+tail,'proposal'),undefined,action+' '+tail);
    }
  }
});

test('A local surface may precede the panel or qualify its pronoun without changing the target',()=>{
  for(const [intent,panel] of [['settings','the browser preferences pane'],['help','the built-in Help section']]){
    for(const surface of ['in this window','on my display','in the current browser window']){
      for(const goal of ['look at','look through','take a quick look at','review']){
        const text=surface+', please show me '+panel+' for me to '+goal+'.';
        assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
      }
      for(const context of ['I want to use @','I need to get @ open','I want to look over @ in here']){
        const text=context.replace('@',panel)+'. Bring it up '+surface+'.';
        assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
      }
    }
    for(const invalid of ['in a new window','on another device','from your profile','in a private window']){
      for(const text of [invalid+', please open '+panel,'I want to use '+panel+'. Open it '+invalid]){
        assert.equal(parseCommand(text,'proposal'),undefined,text);
      }
    }
  }
});

test('Documentation sources and visible content require local, bounded complements',()=>{
  for(const source of ['from the Help pane','within the browser Help center','via the built-in Help section']){
    for(const item of ['the user manual','the guide','the documentation']){
      const text='Display '+item+' '+source+' for me to look through.';
      assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
    }
  }
  for(const content of ['what I have displayed on screen','what I’ve got up on my screen','the article I have visible here']){
    for(const goal of ['for when I return','for the next time I get back here','so I can resume reading it later','so I can finish reading this article tomorrow']){
      const text='Add '+content+' to my favourites '+goal+'.';
      assert.equal(parseCommand(text,'proposal')?.intent,'bookmark',text);
    }
  }
  for(const text of [
    'Show the guide from the website Help section.', 'Open the manual via an external Help pane.',
    'I want to use Help. Open the settings pane.', 'Go through the Help section and then reset my options.',
    'Bookmark what I have up on another screen.', 'Bookmark this site when I come back.',
    'Save this page to favorites for when I return to the other profile.',
    'In this window, bookmark the other page.', 'From their account, show me the preferences.',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('Navigation directions and later references require a unique local panel',()=>{
  for(const [intent,target] of [['settings','my browser’s options screen'],['help','the built-in support section']]){
    for(const navigate of ['Lead me straight to','Guide me into','Get me onto','Switch over to']){
      const text=navigate+' '+target+'.';
      assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
    }
    for(const refer of ['Direct me there','Get that screen open','Bring that panel up','Take me right there']){
      const text='I want to review '+target+'. '+refer+'.';
      assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
    }
  }
  for(const need of ['I need some guidance','I could use some instructions','I’m looking for a tutorial']){
    const text=need+'. Show me the browser’s Help section.';
    assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
    assert.equal(parseCommand(need+'. Bring it up.','proposal'),undefined,need);
  }
  for(const text of ['Direct me there.', 'Get me onto the settings for this site.',
    'I need some steps for the printer. Open Help.', 'I need Help. Take me to another screen.',
    'Lead me into the browser preferences and change my password.']){
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});

test('Bookmark entries bind the current content and an explicit destination independently of reuse',()=>{
  for(const subject of ['the website in this tab','the article in my active tab','what I’m browsing']){
    for(const operation of ['Create an item in my favourites for @','Add a new entry for @ to the bookmarks list',
      'I need to have a bookmark for @','I’d like @ marked as a browser favorite']){
      for(const future of ['when I use it again','the next time I need it','when I return tomorrow']){
        const text=operation.replace('@',subject)+' for '+future+'.';
        assert.equal(parseCommand(text,'proposal')?.intent,'bookmark',text);
      }
    }
  }
  for(const text of [
    'Make an entry for this page in my reading list.', 'Add an entry for this page in their bookmarks.',
    'Create an item in bookmarks for another tab.', 'Add a new entry for a link in this tab to my favorites.',
    'I want a bookmark for the website in a background tab.', 'Bookmark this when I need it again.',
    'Bookmark this for when you need it again.', 'Give me a bookmark for what I was reading.',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('Coordinated inspection must belong to the user and match the panel',()=>{
  for(const goal of ['I need guidance','I could use some advice','I’m looking for instructions']){
    for(const link of [' so ', ', so ', '. ']){
      const text=goal+link+'please open the browser Help panel.';
      assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
    }
  }
  for(const [intent,target,goal] of [
    ['help','the support library','read the steps'],['help','the built-in Help pane','review the manual'],
    ['settings','the browser preferences','inspect them'],['settings','the settings panel','check my options'],
  ]){
    for(const verb of ['Display','Bring up','Go straight to']){
      for(const form of ['let me @','I’ll @','@ on my own','@ myself']){
        const text=verb+' '+target+' and '+form.replace('@',goal)+'.';
        assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
      }
    }
    for(const extra of ['open another panel','close the tab myself','read it aloud','you can read the manual',
      'reset the preferences myself','let me inspect them and open another page','check the website settings myself']){
      const text='Open '+target+' and '+extra+'.';
      assert.equal(parseCommand(text,'proposal'),undefined,text);
    }
  }
  for(const text of ['Open Help and check my options myself.', 'Show settings and let me read the guide.',
    'Show the Help center and read the instructions.', 'Open settings and inspect them.']){
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});

test('Navigation resolves explicit panel goals, in-product guides and current content',()=>{
  for(const [intent,target] of [['settings','the app settings'],['help','the built-in Help section']]){
    for(const verb of ['reach','locate','get to','navigate to']){
      for(const follow of ['Guide me there','Bring it up','Display that panel']){
        const text='I’d like to '+verb+' '+target+'. '+follow+'.';
        assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
      }
    }
  }
  for(const guide of ['the manual','the guide for my browser','the documentation that ships with Sapifortis']){
    for(const source of ['on the browser Help screen','under the Help menu','within Help','via the Help center']){
      const text='Show me '+guide+' '+source+'.';
      assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
    }
  }
  for(const state of ['open','visible','in focus','displayed on screen','shown in another tab','open in my active tab']){
    const text='Create a bookmark for what is currently '+state+'.';
    assert.equal(parseCommand(text,'proposal')?.intent,state==='shown in another tab'?undefined:'bookmark',text);
  }
  for(const text of ['Show the guide for another program under Help.', 'Show the manual on this site’s help page.',
    'I want to reach the site settings. Take me there.', 'Bookmark what was previously open.']){
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});

test('Tab contents and possessions must identify the active page rather than a link or another tab',()=>{
  for(const tab of ['this tab','my current browser tab','the focused tab','my selected tab']){
    for(const relation of ['what is showing in @','what’s currently displayed in @','the web page from @',
      '@’s current site','@’s address','the article that is visible in @']){
      for(const command of ['Include # in my browser’s favourites','Record # as a bookmark','File # in my bookmarks']){
        const text=command.replace('#',relation.replace('@',tab))+'.';
        assert.equal(parseCommand(text,'proposal')?.intent,'bookmark',text);
      }
    }
    for(const relation of ['the link from @','@’s previous page','the selected link in @','the page next to @']){
      const text='Add '+relation.replace('@',tab)+' to my favorites.';
      assert.equal(parseCommand(text,'proposal'),undefined,text);
    }
  }
  for(const subject of ['this website','this article','the document']){
    for(const clause of ['that I have open','I’ve got in view','which I’m reading','I am currently viewing']){
      const text='Bookmark '+subject+' '+clause+'.';
      assert.equal(parseCommand(text,'proposal')?.intent,'bookmark',text);
    }
  }
  for(const text of ['Bookmark what’s displayed in her active tab.', 'Bookmark the site from the tab to my left.',
    'Add this page to their browser’s favorites.', 'Record this article I read yesterday as a bookmark.',
    'Bookmark the last tab’s URL.', 'Include the site from my other browser tab in my bookmarks.']){
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});

test('Beneficiary, local display and inspection purpose can vary independently',()=>{
  for(const [intent,object,reason] of [
    ['settings','my app preferences','review an option'],['settings','the options pane','check a few settings'],
    ['help','the browser help guide','locate an answer'],['help','the support library','look up the instructions'],
  ]){
    for(const surface of ['here','on this screen','in my current window']){
      for(const order of ['open for me @','open @ for me','for me open @']){
        for(const link of [' to ',' so I can ']){
          const text='Get '+object+' '+order.replace('@',surface)+link+reason+'.';
          assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
        }
      }
      const text='I need a closer look at '+object+' '+surface+'.';
      assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
    }
  }
  for(const product of ['the browser','Sapifortis','this app']){
    const text='Let me read through the guide that ships with '+product+' in Help.';
    assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
  }
  for(const goal of ['an answer','a solution','a topic']){
    const text='I want to locate '+goal+' in the Help center. Please take me there.';
    assert.equal(parseCommand(text,'proposal')?.intent,'help',text);
  }
  for(const text of [
    'Get Help open for someone else here.', 'Get Help open for me in a different browser.',
    'Open settings for me here to change a preference.', 'Open settings to check a password.',
    'Open Help for me here to check a setting.', 'Open Help to check the instructions on an external site.',
    'Read the Help page aloud.', 'I need a look at Help in a new window.',
    'I need an answer from that site. Take me there.', 'Open the settings here for me to disable tracking.',
  ])assert.equal(parseCommand(text,'proposal'),undefined,text);
});

test('Personal motivations introduce only the corresponding local panel',()=>{
  for(const [intent,target,reason] of [
    ['settings','my browser options','I’m hoping to review a preference'],
    ['settings','the preferences pane','I’m looking to adjust a few settings myself'],
    ['help','the built-in guide','I have a quick question about Sapifortis'],
    ['help','the browser Help center','I’m trying to look up the steps'],
  ]){
    for(const lead of [reason+'. ',reason+', so ','']){
      for(const request of ['Let me have @ open','Give me a closer look at @','Let me get @ up']){
        const text=lead+request.replace('@',target)+' in this window.';
        assert.equal(parseCommand(text,'proposal')?.intent,intent,text);
      }
    }
  }
  for(const text of ['I’ve got a question. Open my preferences.', 'I’m hoping to change an option. Open Help.',
    'I have a question about another app. Open Help.', 'I’m looking to change my password. Open settings.',
    'I’ve got a question. Bring it up.', 'Give me a look at the website’s preferences.']){
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});

test('A postposed plan to read applies to a present bookmark with an explicit page',()=>{
  for(const target of ['this site right here','my currently open article','what is displayed on the current page','the active tab here']){
    for(const use of [', I will finish it tomorrow','. I’ll resume reading it later',' for the next time I visit it']){
      for(const operation of ['Bookmark @','Make a bookmark for @','Mark @ as a favorite']){
        const text=operation.replace('@',target)+use+'.';
        assert.equal(parseCommand(text,'proposal')?.intent,'bookmark',text);
      }
    }
  }
  for(const text of ['Bookmark it, I’ll finish it later.', 'Bookmark the link on this page, I’ll read it later.',
    'Bookmark my other open tab here.', 'Bookmark this article when I finish it later.',
    'Make a bookmark for the previous page, I’ll read it later.', 'Bookmark what’s visible on a different page.',
    'Mark this page as a favorite, I’ll read it later and delete it.']){
    assert.equal(parseCommand(text,'proposal'),undefined,text);
  }
});
