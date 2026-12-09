const legal = require('../../utils/legal')

Page({
  data: { title: '', updated: legal.UPDATED, intro: [], sections: [] },

  onLoad(options = {}) {
    const doc = legal.documents[options.type] || legal.documents.privacy
    wx.setNavigationBarTitle({ title: doc.title })
    this.setData({ title: doc.title, intro: doc.intro, sections: doc.sections })
  },
})
